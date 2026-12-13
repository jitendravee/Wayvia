import nextEnv from "@next/env";
import { mkdir, writeFile } from "node:fs/promises";
import { betweenStations, getRoute } from "../../lib/erail/client";
nextEnv.loadEnvConfig(process.cwd());
const checkedAt = new Date().toISOString(),
  reports = [];
try {
  const response = await betweenStations("NDLS", "BCT");
  if (!response?.success || !Array.isArray(response.data))
    throw new Error("Rail service response did not match its parser contract");
  const first = response.data[0];
  if (first) {
    const route = await getRoute(String(first.train_base.train_no));
    if (!route?.success || !Array.isArray(route.data) || !route.data.length)
      throw new Error("Rail route response did not match its parser contract");
  }
  reports.push({
    id: "erail",
    status: "parser-check-passed",
    checkedAt,
    services: response.data.length,
    note: "Website connector sample check; not an official API or a service-date verification.",
  });
} catch (e) {
  reports.push({
    id: "erail",
    status: "unavailable",
    checkedAt,
    error: e instanceof Error ? e.message : "Contract check failed",
  });
}
reports.push({
  id: "ixigo",
  status:
    process.env.IXIGO_CONTRACT_VERIFIED === "1"
      ? "configured-needs-route-check"
      : "unverified",
  checkedAt,
  note: "No automatic bypass of website rate limits. Validate a permitted request contract before enabling.",
});
reports.push({ id: "flights", status: "unsupported", checkedAt });
await mkdir("data/local-transit/runs", { recursive: true });
await writeFile(
  "data/local-transit/runs/providers.json",
  JSON.stringify({ checkedAt, reports }, null, 2),
);
console.log(JSON.stringify(reports));
if (reports.some((r) => r.status === "unavailable")) process.exitCode = 1;
