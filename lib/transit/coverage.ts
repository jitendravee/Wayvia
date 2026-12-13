import { readFile } from "node:fs/promises";
import path from "node:path";
import manifest from "../../data/transit/sources.json";

export async function coverage() {
  const sources = await Promise.all(
    manifest.sources.map(async (source) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(
          await readFile(
            path.join(
              process.cwd(),
              "data/local-transit/metadata",
              source.id + ".json",
            ),
            "utf8",
          ),
        );
      } catch {}
      const today = new Date(Date.now() + 330 * 60000)
        .toISOString()
        .slice(0, 10)
        .replaceAll("-", "");
      const expired =
        typeof meta.validUntil === "string" && meta.validUntil < today;
      const future =
        typeof meta.validFrom === "string" && meta.validFrom > today;
      return {
        id: source.id,
        region: source.region,
        publisher: source.publisher,
        provenance: source.provenance,
        license: source.license,
        licenseUrl: source.licenseUrl,
        url: source.url,
        accuracy: source.accuracy,
        note: source.note,
        status: !source.enabled
          ? "disabled"
          : expired
            ? "expired"
            : future
              ? "future"
              : meta.activeFile
                ? meta.status === "quarantined"
                  ? "previous-version"
                  : "ready"
                : meta.status || "not-downloaded",
        checkedAt: meta.checkedAt,
        retrievedAt: meta.retrievedAt,
        validFrom: meta.validFrom,
        validUntil: meta.validUntil,
        counts: meta.counts,
        realtime: false,
      };
    }),
  );
  let contracts: unknown;
  try {
    contracts = JSON.parse(
      await readFile(
        path.join(process.cwd(), "data/local-transit/runs/providers.json"),
        "utf8",
      ),
    );
  } catch {}
  return {
    operationalFeedConfigured: !!process.env.RAIL_STATUS_PROVIDER_URL,
    providerChecks: contracts,
    generatedAt: new Date().toISOString(),
    sources,
    providers: [
      {
        id: "erail",
        mode: "train",
        status: "website-connector",
        note: "Third-party observations; prices and operational status require freshness checks.",
      },
      {
        id: "ixigo",
        mode: "bus",
        status:
          process.env.IXIGO_CONTRACT_VERIFIED === "1"
            ? "enabled"
            : "unverified",
        note: "Service request contract must be validated before production use.",
      },
      {
        id: "flights",
        mode: "flight",
        status: "unsupported",
        note: "No live flight provider configured.",
      },
    ],
    routing: {
      engine: process.env.LOCAL_TRANSIT_BASE_URL ? "MOTIS" : "regional GTFS",
      streetRouting: !!process.env.LOCAL_TRANSIT_BASE_URL,
    },
    storage: process.env.DATABASE_URL ? "postgres" : "local-files",
  };
}
