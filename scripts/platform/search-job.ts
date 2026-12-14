import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd());
const { executeSearch } = await import("../../lib/platform/searches");
const { database } = await import("../../lib/platform/store");
const [id, owner] = process.argv.slice(2);
if (!id || !owner) throw new Error("Missing search job identity");
try {
  await executeSearch(id, owner);
} finally {
  await database()?.end();
}
// executeSearch's wall-clock deadline must also terminate any losing provider promises.
process.exit(0);
