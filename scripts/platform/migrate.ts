import nextEnv from "@next/env";
const { loadEnvConfig } = nextEnv;
import { database } from "../../lib/platform/store";
loadEnvConfig(process.cwd());
// Neon recommends its direct endpoint for schema changes; runtime queries
// continue to use the pooled DATABASE_URL in the web app and workers.
if (process.env.DATABASE_DIRECT_URL)
  process.env.DATABASE_URL = process.env.DATABASE_DIRECT_URL;
const db = database();
if (!db) throw new Error("Set DATABASE_URL before migrating");
await db.query(`
CREATE TABLE IF NOT EXISTS source_versions (source_id text NOT NULL, sha256 text NOT NULL, metadata jsonb NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(source_id,sha256));
CREATE TABLE IF NOT EXISTS transit_stops (id text PRIMARY KEY,source_id text NOT NULL,external_id text NOT NULL,name text NOT NULL,lat double precision NOT NULL,lon double precision NOT NULL,attributes jsonb NOT NULL,UNIQUE(source_id,external_id));
CREATE INDEX IF NOT EXISTS transit_stops_region ON transit_stops(source_id);
CREATE TABLE IF NOT EXISTS transit_patterns (id text PRIMARY KEY,source_id text NOT NULL,pattern jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS evidence_chunks (id text PRIMARY KEY,source_id text NOT NULL,entity_ids text[] NOT NULL,body text NOT NULL,metadata jsonb NOT NULL,embedding real[],search_text tsvector GENERATED ALWAYS AS(to_tsvector('simple',body)) STORED);
CREATE INDEX IF NOT EXISTS evidence_text ON evidence_chunks USING gin(search_text);
CREATE INDEX IF NOT EXISTS evidence_entities ON evidence_chunks USING gin(entity_ids);
CREATE TABLE IF NOT EXISTS wayvaya_records (id text PRIMARY KEY, kind text NOT NULL, owner text NOT NULL, version integer NOT NULL,value jsonb NOT NULL, updated_at timestamptz NOT NULL,expires_at timestamptz);
CREATE INDEX IF NOT EXISTS wayvaya_records_owner ON wayvaya_records(owner,kind);
CREATE INDEX IF NOT EXISTS wayvaya_records_expiry ON wayvaya_records(expires_at);
`);
for (const extension of ["postgis", "vector"]) {
  const available = await db.query(
    "SELECT 1 FROM pg_available_extensions WHERE name=$1",
    [extension],
  );
  if (available.rowCount)
    await db.query(`CREATE EXTENSION IF NOT EXISTS ${extension}`);
  else
    console.log(
      `${extension}: not installed; portable coordinate / lexical retrieval remains enabled`,
    );
}
const spatial = await db.query(
  "SELECT 1 FROM pg_extension WHERE extname='postgis'",
);
if (spatial.rowCount)
  await db.query(
    "ALTER TABLE transit_stops ADD COLUMN IF NOT EXISTS location geography(Point,4326); CREATE INDEX IF NOT EXISTS transit_stops_spatial ON transit_stops USING gist(location)",
  );
const vector = await db.query(
  "SELECT 1 FROM pg_extension WHERE extname='vector'",
);
if (vector.rowCount)
  await db.query(
    "ALTER TABLE evidence_chunks ADD COLUMN IF NOT EXISTS embedding_vector vector(384); CREATE INDEX IF NOT EXISTS evidence_vector ON evidence_chunks USING hnsw(embedding_vector vector_cosine_ops)",
  );
console.log("Wayvaya schema ready");
await db.end();
