import { readFile, stat, readdir } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import type { BusFeed } from "./gtfs";
import { readDatabaseFeeds } from "../transit/database-feeds";
import manifest from "../../data/transit/sources.json";

let cache: { mtime: number; feed: BusFeed } | undefined;
const regionalCache = new Map<string, { mtime: number; feed: BusFeed }>();
export async function readLocalFeeds(
  options: { root?: string; databaseFeeds?: typeof readDatabaseFeeds } = {},
): Promise<BusFeed[]> {
  const root = options.root ?? path.join(process.cwd(), "data/local-transit");
  const names = await readdir(path.join(root, "metadata")).catch(
    () => [] as string[],
  );
  const feeds = await Promise.all(
    names
      .filter((n) => n.endsWith(".json"))
      .map(async (name) => {
        try {
          const meta = JSON.parse(
            await readFile(path.join(root, "metadata", name), "utf8"),
          );
          if (!meta.enabled || !meta.activeFile) return null;
          const file = path.resolve(process.cwd(), meta.activeFile);
          if (!file.startsWith(root + path.sep)) return null;
          const info = await stat(file),
            cached = regionalCache.get(file);
          if (cached?.mtime === info.mtimeMs) return cached.feed;
          const feed: BusFeed = JSON.parse(
            gunzipSync(await readFile(file)).toString(),
          );
          regionalCache.set(file, { mtime: info.mtimeMs, feed });
          return feed;
        } catch {
          return null;
        }
      }),
  );
  const ready = feeds.filter((f): f is BusFeed => f !== null);
  const expected = manifest.sources.filter((s) => s.enabled);
  if (expected.every((s) => ready.some((f) => f.id === s.id))) return ready;
  const remote = await (options.databaseFeeds ?? readDatabaseFeeds)().catch(
    () => [],
  );
  const merged = new Map(remote.map((f) => [f.id, f]));
  for (const feed of ready) merged.set(feed.id, feed);
  if (merged.size) return [...merged.values()];
  if (options.root) return [];
  const legacy = await readLocalFeed();
  return legacy ? [legacy] : [];
}
export async function readLocalFeed(): Promise<BusFeed | null> {
  try {
    const file = path.join(
      process.cwd(),
      "data/local-transit/delhi-buses.json.gz",
    );
    const info = await stat(file);
    if (cache?.mtime === info.mtimeMs) return cache.feed;
    const feed: BusFeed = JSON.parse(
      gunzipSync(await readFile(file)).toString(),
    );
    cache = { mtime: info.mtimeMs, feed };
    return feed;
  } catch {
    return null;
  }
}
