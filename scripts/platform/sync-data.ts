import nextEnv from "@next/env";
const { loadEnvConfig } = nextEnv;
import { readFile, readdir } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { database } from "../../lib/platform/store";
loadEnvConfig(process.cwd());
export async function syncData() {
  const db = database();
  if (!db) {
    console.log(
      "DATABASE_URL absent: regional files remain the local data store",
    );
    return;
  }
  const metadata = path.join(process.cwd(), "data/local-transit/metadata");
  for (const name of await readdir(metadata).catch(() => [])) {
    if (!name.endsWith(".json")) continue;
    const meta = JSON.parse(await readFile(path.join(metadata, name), "utf8"));
    if (!meta.activeFile) continue;
    const feed = JSON.parse(
      gunzipSync(await readFile(path.resolve(meta.activeFile))).toString(),
    );
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM transit_stops WHERE source_id=$1", [
        meta.id,
      ]);
      await client.query("DELETE FROM transit_patterns WHERE source_id=$1", [
        meta.id,
      ]);
      const stops = Object.entries(feed.stops).map(([id, s]) => ({
        id: `${meta.id}:${id}`,
        source_id: meta.id,
        external_id: id,
        ...(s as object),
        attributes: s,
      }));
      for (let i = 0; i < stops.length; i += 1000)
        await client.query(
          "INSERT INTO transit_stops(id,source_id,external_id,name,lat,lon,attributes) SELECT id,source_id,external_id,name,lat,lon,attributes FROM jsonb_to_recordset($1::jsonb) AS x(id text,source_id text,external_id text,name text,lat double precision,lon double precision,attributes jsonb)",
          [JSON.stringify(stops.slice(i, i + 1000))],
        );
      const spatial = await client.query(
        "SELECT 1 FROM pg_extension WHERE extname='postgis'",
      );
      if (spatial.rowCount)
        await client.query(
          "UPDATE transit_stops SET location=ST_SetSRID(ST_MakePoint(lon,lat),4326)::geography WHERE source_id=$1",
          [meta.id],
        );
      for (let i = 0; i < feed.patterns.length; i += 300) {
        const batch = feed.patterns
          .slice(i, i + 300)
          .map((p: unknown, j: number) => ({
            id: `${meta.id}:${i + j}`,
            source_id: meta.id,
            pattern: p,
          }));
        await client.query(
          "INSERT INTO transit_patterns SELECT id,source_id,pattern FROM jsonb_to_recordset($1::jsonb) AS x(id text,source_id text,pattern jsonb)",
          [JSON.stringify(batch)],
        );
      }
      const feedMetadata = Object.fromEntries(
        Object.entries(feed).filter(
          ([key]) => key !== "stops" && key !== "patterns",
        ),
      );
      await client.query(
        "INSERT INTO source_versions(source_id,sha256,metadata) VALUES($1,$2,$3) ON CONFLICT(source_id,sha256) DO UPDATE SET metadata=EXCLUDED.metadata,imported_at=now()",
        [meta.id, meta.sha256, JSON.stringify({ ...meta, feedMetadata })],
      );
      await client.query("COMMIT");
      console.log(`${meta.id}: ${stops.length} stops synchronized`);
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }
  const index = JSON.parse(
    await readFile("data/station-rag/index.json", "utf8"),
  );
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM evidence_chunks");
    const vector = await client.query(
      "SELECT 1 FROM pg_extension WHERE extname='vector'",
    );
    for (const chunk of index.chunks) {
      const source = index.sources.find(
        (s: { id: string }) => s.id === chunk.sourceId,
      );
      await client.query(
        "INSERT INTO evidence_chunks(id,source_id,entity_ids,body,metadata,embedding) VALUES($1,$2,$3,$4,$5,$6)",
        [
          chunk.id,
          chunk.sourceId,
          chunk.entityIds,
          chunk.text,
          JSON.stringify({ source, page: chunk.page }),
          chunk.embedding || null,
        ],
      );
      if (vector.rowCount && chunk.embedding?.length === 384)
        await client.query(
          "UPDATE evidence_chunks SET embedding_vector=$1::vector WHERE id=$2",
          [JSON.stringify(chunk.embedding), chunk.id],
        );
    }
    await client.query("COMMIT");
    console.log(`${index.chunks.length} evidence passages synchronized`);
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
if (process.argv[1]?.endsWith("sync-data.ts")) {
  await syncData();
  await database()?.end();
}
