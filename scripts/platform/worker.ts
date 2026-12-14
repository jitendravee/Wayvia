import nextEnv from "@next/env";
const { loadEnvConfig } = nextEnv;
import { execFile } from "node:child_process";
import { promisify } from "node:util";
loadEnvConfig(process.cwd());
const run = promisify(execFile);
const { database } = await import("../../lib/platform/store");
const { syncData } = await import("./sync-data");
export async function task(name: string, data: Record<string, string> = {}) {
  if (name === "search") {
    try {
      const result = await run(
        process.execPath,
        [
          "--max-old-space-size=768",
          "--import",
          "tsx",
          "scripts/platform/search-job.ts",
          data.id,
          data.owner,
        ],
        { timeout: 70000, maxBuffer: 1000000, killSignal: "SIGKILL" },
      );
      console.log(result.stdout);
    } catch {
      const { failInterruptedSearch } =
        await import("../../lib/platform/searches");
      await failInterruptedSearch(
        data.id,
        data.owner,
        "Search worker stopped before completing. Please retry; your existing trips are preserved.",
      );
      throw new Error(
        "Isolated search process stopped or exceeded its execution budget",
      );
    }
  } else if (name === "refresh-transit") {
    let failure: unknown;
    try {
      const result = await run("python3", ["scripts/local-transit/ingest.py"], {
        timeout: 600000,
        maxBuffer: 1000000,
      });
      console.log(result.stdout);
    } catch (e) {
      failure = e;
    }
    await syncData();
    if (process.env.AUTO_REFRESH_ROUTING === "1") {
      const result = await run(
        "python3",
        ["scripts/local-transit/routing.py", "--serve"],
        { timeout: 1200000, maxBuffer: 1000000 },
      );
      console.log(result.stdout);
    }
    if (failure) throw failure;
  } else if (name === "refresh-documents") {
    const result = await run(
      process.execPath,
      ["--import", "tsx", "scripts/documents/ingest.ts"],
      { timeout: 600000, maxBuffer: 1000000 },
    );
    console.log(result.stdout);
    await syncData();
  } else if (name === "provider-contracts") {
    const result = await run(
      process.execPath,
      ["--import", "tsx", "scripts/platform/providers.ts"],
      { timeout: 60000, maxBuffer: 1000000 },
    );
    console.log(result.stdout);
  } else if (name === "discover-sources") {
    const result = await run(
      process.execPath,
      ["scripts/local-transit/discover.mjs"],
      { timeout: 60000, maxBuffer: 1000000 },
    );
    console.log(result.stdout);
    const docs = await run(
      process.execPath,
      ["scripts/documents/discover.mjs"],
      { timeout: 60000, maxBuffer: 1000000 },
    );
    console.log(docs.stdout);
  } else if (name === "poll-trips") {
    const { pollActiveTrips } = await import("../../lib/trips/monitor");
    await pollActiveTrips();
  } else if (name === "cleanup") {
    await database()?.query(
      "DELETE FROM wayvaya_records WHERE expires_at<now()",
    );
  } else throw new Error("Unknown runner");
}
if (process.argv.includes("--once")) {
  await task(process.argv[process.argv.indexOf("--once") + 1] || "poll-trips");
  await database()?.end();
} else {
  if (!process.env.REDIS_URL)
    throw new Error(
      "Set REDIS_URL to run durable scheduled workers. Use --once for manual runs.",
    );
  const { Worker } = await import("bullmq"),
    { redisConnection, jobQueue, queueName } =
      await import("../../lib/platform/queue");
  const queue = jobQueue();
  for (const [name, every] of [
    ["refresh-transit", 86400000],
    ["refresh-documents", 86400000],
    ["discover-sources", 7 * 86400000],
    ["provider-contracts", 86400000],
    ["poll-trips", 60000],
    ["cleanup", 86400000],
  ] as const)
    await queue.upsertJobScheduler(name, { every }, { name, data: {} });
  const worker = new Worker(queueName, (job) => task(job.name, job.data), {
    connection: redisConnection(),
    concurrency: 3,
  });
  worker.on("failed", (job, error) =>
    console.error(`Runner ${job?.name} failed: ${error.message}`),
  );
  console.log("Wayvaya scheduled workers running");
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, async () => {
      await worker.close();
      await queue.close();
      await database()?.end();
      process.exit(0);
    });
  }
}
