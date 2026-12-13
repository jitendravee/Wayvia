import { readFile, stat } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import type { BusFeed } from "./gtfs";

let cache: { mtime: number; feed: BusFeed } | undefined;
export async function readLocalFeed(): Promise<BusFeed | null> {
  try {
    const file = path.join(process.cwd(), "data/local-transit/delhi-buses.json.gz");
    const info = await stat(file);
    if (cache?.mtime === info.mtimeMs) return cache.feed;
    const feed: BusFeed = JSON.parse(gunzipSync(await readFile(file)).toString());
    cache = { mtime: info.mtimeMs, feed }; return feed;
  } catch { return null; }
}
