import type { Pool, PoolClient } from "pg";
import { database } from "../platform/store";
import type { BusFeed } from "../door-to-door/gtfs";

type Metadata = Record<string, unknown> & {
  id: string;
  enabled?: boolean;
  feedMetadata?: Omit<BusFeed, "stops" | "patterns">;
};
export async function publishedTransitMetadata(
  client: Pick<PoolClient, "query"> | undefined = database(),
) {
  if (!client) return [] as Metadata[];
  const result = await client.query(
    "SELECT DISTINCT ON (source_id) source_id,metadata FROM source_versions ORDER BY source_id,imported_at DESC",
  );
  return result.rows.map((row) => ({
    ...row.metadata,
    id: row.source_id,
  })) as Metadata[];
}

let cached: { pool: Pool; expires: number; feeds: BusFeed[] } | undefined;
let pending: { pool: Pool; task: Promise<BusFeed[]> } | undefined;

/** Reconstruct validated published schedules on hosts without local GTFS files. */
export async function readDatabaseFeeds(pool = database()): Promise<BusFeed[]> {
  if (!pool) return [];
  if (cached?.pool === pool && cached.expires > Date.now()) return cached.feeds;
  if (pending?.pool === pool) return pending.task;
  const task = (async () => {
    const client = await pool.connect();
    try {
      // Metadata and rows must belong to the same atomic published snapshot.
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const metadata = (await publishedTransitMetadata(client)).filter(
        (m) =>
          m.enabled &&
          m.feedMetadata &&
          Array.isArray(m.feedMetadata.calendar) &&
          Array.isArray(m.feedMetadata.exceptions),
      );
      const feeds: BusFeed[] = [];
      for (const meta of metadata) {
        const stops = await client.query(
          "SELECT external_id,attributes FROM transit_stops WHERE source_id=$1",
          [meta.id],
        );
        const patterns = await client.query(
          "SELECT pattern FROM transit_patterns WHERE source_id=$1 ORDER BY id",
          [meta.id],
        );
        if (!stops.rowCount || !patterns.rowCount) continue;
        feeds.push({
          ...meta.feedMetadata!,
          id: meta.id,
          stops: Object.fromEntries(
            stops.rows.map((s) => [s.external_id, s.attributes]),
          ),
          patterns: patterns.rows.map((p) => p.pattern),
        });
      }
      await client.query("COMMIT");
      if (feeds.length) cached = { pool, expires: Date.now() + 300_000, feeds };
      return feeds;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  })().finally(() => {
    if (pending?.task === task) pending = undefined;
  });
  pending = { pool, task };
  return task;
}
