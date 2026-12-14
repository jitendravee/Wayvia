import { Queue } from "bullmq";
export function redisConnection() {
  const url = new URL(process.env.REDIS_URL || "redis://127.0.0.1:6379");
  if (url.protocol !== "redis:" && url.protocol !== "rediss:")
    throw new Error(
      "REDIS_URL must use redis:// or rediss:// (TCP), not a REST URL.",
    );
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: decodeURIComponent(url.username) || undefined,
    password: decodeURIComponent(url.password) || undefined,
    db: Number(url.pathname.slice(1) || 0),
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}
export const queueName = "wayvaya";
export function jobQueue() {
  return new Queue(queueName, {
    connection: redisConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 3000 },
      removeOnComplete: 200,
      removeOnFail: 200,
    },
  });
}
export async function enqueueSearch(id: string, owner: string) {
  const queue = jobQueue();
  try {
    await queue.add(
      "search",
      { id, owner },
      { jobId: id, attempts: 1, priority: 1 },
    );
  } finally {
    await queue.close();
  }
}
