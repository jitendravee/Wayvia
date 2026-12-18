# Neon and hosted Redis

Keep credentials in server secrets or ignored `.env.local`, never in Git or browser variables.

## Neon

Set `DATABASE_URL` to Neon's pooled connection string and `DATABASE_DIRECT_URL` to the direct connection string from the same database's Connect panel. `npm run platform:migrate` prefers the direct URL; the web app and workers keep using the pooled URL. Keep TLS enabled. See [Neon connection pooling](https://neon.com/docs/connect/connection-pooling).

For a fresh database:

```sh
npm run platform:migrate
npm run transit:ingest
npm run documents:ingest
npm run data:sync
```

`data:sync` replaces the published transit/evidence rows from the current validated files. It does not transfer saved trips/searches from another database. Preserve those separately when migrating existing data. Restart the web process and worker after changing their database settings; already-created connection pools retain their original connection.

## Redis

For Neon-only local development, set `REDIS_URL=` in `.env.local` and restart `npm run dev`. Searches use the request-triggered runner and an in-process cache; saved records remain in Neon. `ECONNREFUSED 127.0.0.1:56379` means a local Redis URL is enabled but the service is not running. `npm run dev` starts Next.js; it does not start Redis or a queue worker. Enable Redis only when both Redis and the worker are available.

The app uses BullMQ with ioredis. Both web and worker need the same Redis instance and queue namespace. A managed provider must support TCP/TLS, Lua and blocking Redis operations; an HTTP REST endpoint alone is insufficient.

For Upstash:

1. Create a Redis database near the worker's hosting region.
2. Keep TLS enabled and eviction disabled. Queue keys must not be evicted to make room for cache entries.
3. Copy its TCP connection URL from the Connect panel into the server-only `REDIS_URL` setting, typically `rediss://default:PASSWORD@HOST:6379`. Use the provider's actual port and URL-encoded credentials.
4. Configure the same value on the web service and worker. `UPSTASH_REDIS_REST_URL` and a REST token are not consumed by this implementation.
5. Start `npm run workers` as a supervised, always-running process alongside the deployed application.
6. Verify an actual search reaches completion. Redis alone does not execute jobs; a connected worker is required.

Upstash documents [BullMQ compatibility](https://upstash.com/docs/redis/integrations/bullmq). BullMQ polls Redis even when idle, so check command usage against the selected plan. [BullMQ recommends `maxmemory-policy=noeviction`](https://docs.bullmq.io/guide/connections); for self-hosted Redis also enable persistence, as the existing Compose configuration does.

## Files and routing remain separate

Neon stores application records, normalized transit rows and RAG evidence/embeddings. `data:sync` also publishes each feed's calendars, exceptions and metadata. When `data/local-transit` files are absent, the local schedule router reconstructs the published feeds from Neon; it does not invent daily operating schedules. Redis stores queue state and temporary search caches. MOTIS street geometry still requires a separately deployed regional router. Without it, regional bus/metro schedules use explicitly estimated walking access.

For the current Neon-only Vercel preview, omit `REDIS_URL`, local loopback router URLs and Ollama model settings. The API uses its existing request-triggered search runner, buses are enabled by default, and regional schedules load from Neon. Long-running ingestion, active-trip polling and MOTIS still need their own runtime. Adding `REDIS_URL` requires a reachable Redis instance and a connected worker.

Ollama currently uses a loopback endpoint. Run it on the calling host for model-backed retrieval, or use the existing lexical evidence fallback. Reuse the embedding model that produced the stored vectors, or regenerate the embeddings before switching models.
