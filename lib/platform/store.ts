import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

export type Stored<T = unknown> = {
  id: string;
  kind: string;
  owner: string;
  version: number;
  value: T;
  updatedAt: string;
  expiresAt?: string;
};
const root = () =>
  process.env.WAYVAYA_DATA_DIR || path.join(process.cwd(), "data/wayvaya");
const globalDB = globalThis as typeof globalThis & {
  wayvayaPool?: Pool;
  wayvayaInit?: Promise<void>;
  wayvayaWrites?: Map<string, Promise<unknown>>;
};
export const ownerHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function database(): Pool | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  if (!globalDB.wayvayaPool) {
    globalDB.wayvayaPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 8,
      connectionTimeoutMillis: 5000,
    });
    globalDB.wayvayaPool.on("error", () =>
      console.error(
        "Database connection interrupted; subsequent requests will reconnect.",
      ),
    );
  }
  return globalDB.wayvayaPool;
}
async function init() {
  const db = database();
  if (!db) return;
  await (globalDB.wayvayaInit ??= db
    .query(
      `CREATE TABLE IF NOT EXISTS wayvaya_records (id text PRIMARY KEY, kind text NOT NULL, owner text NOT NULL, version integer NOT NULL, value jsonb NOT NULL, updated_at timestamptz NOT NULL, expires_at timestamptz); CREATE INDEX IF NOT EXISTS wayvaya_records_owner ON wayvaya_records(owner,kind); CREATE INDEX IF NOT EXISTS wayvaya_records_expiry ON wayvaya_records(expires_at);`,
    )
    .then(() => undefined)
    .catch((e) => {
      globalDB.wayvayaInit = undefined;
      throw e;
    }));
}
function filename(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid record id");
  return path.join(root(), id + ".json");
}
export async function readRecord<T>(
  id: string,
  owner: string,
  kind?: string,
): Promise<Stored<T> | null> {
  filename(id);
  const db = database();
  let record: Stored<T> | undefined;
  if (db) {
    await init();
    const r = await db.query(
      "SELECT id,kind,owner,version,value,updated_at,expires_at FROM wayvaya_records WHERE id=$1 AND owner=$2",
      [id, owner],
    );
    const row = r.rows[0];
    if (row)
      record = {
        id: row.id,
        kind: row.kind,
        owner: row.owner,
        version: row.version,
        value: row.value,
        updatedAt: row.updated_at.toISOString(),
        expiresAt: row.expires_at?.toISOString(),
      };
  } else {
    try {
      record = JSON.parse(await readFile(filename(id), "utf8"));
    } catch {
      return null;
    }
  }
  if (
    !record ||
    record.owner !== owner ||
    (kind && record.kind !== kind) ||
    (record.expiresAt && Date.parse(record.expiresAt) < Date.now())
  )
    return null;
  return record;
}
export async function putRecord<T>(
  record: Stored<T>,
  expectedVersion?: number,
): Promise<Stored<T>> {
  filename(record.id);
  const db = database();
  if (db) {
    await init();
    const r =
      expectedVersion === undefined
        ? await db.query(
            "INSERT INTO wayvaya_records(id,kind,owner,version,value,updated_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id",
            [
              record.id,
              record.kind,
              record.owner,
              record.version,
              JSON.stringify(record.value),
              record.updatedAt,
              record.expiresAt || null,
            ],
          )
        : await db.query(
            "UPDATE wayvaya_records SET value=$1,version=$2,updated_at=$3,expires_at=$4 WHERE id=$5 AND owner=$6 AND version=$7 RETURNING id",
            [
              JSON.stringify(record.value),
              record.version,
              record.updatedAt,
              record.expiresAt || null,
              record.id,
              record.owner,
              expectedVersion,
            ],
          );
    if (!r.rowCount) throw new Error("CONFLICT");
    return record;
  }
  const writes = (globalDB.wayvayaWrites ??= new Map());
  const previous = writes.get(record.id) ?? Promise.resolve();
  const task = previous
    .catch(() => {})
    .then(async () => {
      const old = await readRecord(record.id, record.owner);
      if (
        expectedVersion === undefined ? !!old : old?.version !== expectedVersion
      )
        throw new Error("CONFLICT");
      await mkdir(root(), { recursive: true, mode: 0o700 });
      const tmp = filename(record.id) + "." + randomUUID() + ".tmp";
      await writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
      await rename(tmp, filename(record.id));
      return record;
    });
  writes.set(record.id, task);
  try {
    return await task;
  } finally {
    if (writes.get(record.id) === task) writes.delete(record.id);
  }
}
export async function listRecords<T>(
  owner: string,
  kind: string,
): Promise<Stored<T>[]> {
  const db = database();
  if (db) {
    await init();
    const r = await db.query(
      "SELECT id FROM wayvaya_records WHERE owner=$1 AND kind=$2 AND (expires_at IS NULL OR expires_at>now()) ORDER BY updated_at DESC LIMIT 50",
      [owner, kind],
    );
    return (
      await Promise.all(r.rows.map((r) => readRecord<T>(r.id, owner, kind)))
    ).filter((r): r is Stored<T> => r !== null);
  }
  const { readdir } = await import("node:fs/promises");
  const files = await readdir(root()).catch(() => []);
  return (
    await Promise.all(
      files
        .filter((f) => f.endsWith(".json"))
        .map((f) => readRecord<T>(f.slice(0, -5), owner, kind)),
    )
  )
    .filter((r): r is Stored<T> => r !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 50);
}
export const newRecord = <T>(
  kind: string,
  owner: string,
  value: T,
  ttlMs?: number,
): Stored<T> => ({
  id: randomUUID(),
  kind,
  owner,
  value,
  version: 1,
  updatedAt: new Date().toISOString(),
  ...(ttlMs ? { expiresAt: new Date(Date.now() + ttlMs).toISOString() } : {}),
});
