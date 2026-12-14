import type { CandidateGenerationResult } from "./searchCache";
import type { SearchCache } from "./searchCache";

/**
 * In-memory search result cache.
 *
 * For simplicity, we use a plain Map with lazy expiration cleanup.
 * In a production setting with multiple instances, this would be replaced
 * with a Redis-backed implementation.
 */
export class LocalSearchCache<
  T = CandidateGenerationResult,
> implements SearchCache<T> {
  private cache = new Map<
    string,
    {
      value: T;
      expiresAt: number; // timestamp in ms
      size: number;
    }
  >();
  private bytes = 0;

  private readonly defaultTtlSeconds: number;
  private readonly maxEntries: number;

  constructor(
    options: {
      defaultTtlSeconds?: number;
      maxEntries?: number;
    } = {},
  ) {
    this.defaultTtlSeconds = options.defaultTtlSeconds ?? 20 * 60; // 20 minutes
    this.maxEntries = options.maxEntries ?? 500; // reasonable limit
  }

  async get(key: string): Promise<T | null> {
    const entry = this.cache.get(key);
    if (!entry) {
      return null;
    }

    const now = Date.now();
    if (now >= entry.expiresAt) {
      // Expired - remove it
      this.bytes -= entry.size;
      this.cache.delete(key);
      return null;
    }

    return entry.value;
  }

  async set(
    key: string,
    value: T,
    ttlSeconds: number = this.defaultTtlSeconds,
  ): Promise<void> {
    const size = Buffer.byteLength(JSON.stringify(value));
    if (size > 16_000_000) return;
    await this.delete(key);
    while (this.bytes + size > 64_000_000 && this.cache.size) {
      const oldest = this.cache.keys().next().value;
      if (oldest) await this.delete(oldest);
    }
    // Enforce max size by removing oldest entries if needed (simple LRU approximation)
    if (this.cache.size >= this.maxEntries) {
      // Remove the first entry (approximate LRU - could be improved)
      const firstKey = this.cache.keys().next().value;
      if (firstKey !== undefined) {
        await this.delete(firstKey);
      }
    }

    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
      size,
    });
    this.bytes += size;
  }

  async delete(key: string): Promise<void> {
    this.bytes -= this.cache.get(key)?.size || 0;
    this.cache.delete(key);
  }

  async clear(): Promise<void> {
    this.cache.clear();
    this.bytes = 0;
  }
}

/**
 * Factory function to create a search cache instance.
 * In the future, this could read from environment variables to choose
 * between local memory and Redis implementations.
 */
