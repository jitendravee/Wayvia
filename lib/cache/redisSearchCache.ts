import { Redis } from "ioredis";
import { createHash } from "node:crypto";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { LocalSearchCache } from "./localSearchCache";
const compress = promisify(gzip),
  expand = promisify(gunzip);
export class RedisSearchCache<T> extends LocalSearchCache<T> {
  private redis: Redis;
  private ready: Promise<unknown>;
  constructor(
    private options: { defaultTtlSeconds?: number; maxEntries?: number } = {},
  ) {
    super(options);
    this.redis = new Redis(process.env.REDIS_URL!, {
      lazyConnect: true,
      connectTimeout: 2000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.redis.on("error", () => {});
    this.ready = this.redis.connect().catch(() => null);
  }
  private key(key: string) {
    return (
      "wayvaya:search:v7:" + createHash("sha256").update(key).digest("hex")
    );
  }
  override async get(key: string): Promise<T | null> {
    try {
      await this.ready;
      const raw = await this.redis.getBuffer(this.key(key));
      if (raw) {
        const value = await expand(raw, { maxOutputLength: 120_000_000 });
        return JSON.parse(value.toString()) as T;
      }
    } catch {
      /* Cache failure does not turn a provider search into an application failure. */
    }
    return super.get(key);
  }
  override async set(
    key: string,
    value: T,
    ttlSeconds = this.options.defaultTtlSeconds ?? 1200,
  ) {
    try {
      await this.ready;
      const raw = JSON.stringify(value);
      if (Buffer.byteLength(raw) > 120_000_000) return;
      const compressed = await compress(raw, { level: 1 });
      if (compressed.length < 16_000_000) {
        await this.redis.set(this.key(key), compressed, "EX", ttlSeconds);
        return;
      }
    } catch {}
    await super.set(key, value, ttlSeconds);
  }
  override async delete(key: string) {
    try {
      await this.ready;
      await this.redis.del(this.key(key));
    } catch {}
    await super.delete(key);
  }
}
