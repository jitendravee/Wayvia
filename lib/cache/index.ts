export * from "./searchCache";
export * from "./localSearchCache";
import { LocalSearchCache } from "./localSearchCache";
import { RedisSearchCache } from "./redisSearchCache";
import type { CandidateGenerationResult } from "./searchCache";
export function createSearchCache<T = CandidateGenerationResult>(options?: {
  defaultTtlSeconds?: number;
  maxEntries?: number;
}) {
  return process.env.REDIS_URL
    ? new RedisSearchCache<T>(options)
    : new LocalSearchCache<T>(options);
}
