import { z } from "zod";
import { busSearchEnabled } from "../providers/ixigo/config";
import { runJourneySearch, type JourneySearchParams } from "../searchJourney";
import {
  newRecord,
  putRecord,
  readRecord,
  listRecords,
  type Stored,
} from "./store";
import { journeyIdentity } from "../journey/unified";
import type { SearchResponse } from "@/app/types";
import {
  withProviderObservations,
  type ProviderOutcome,
} from "../transport/outcomes";

const point = z.object({
  label: z.string().min(1).max(300),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});
export const doorSchema = z.object({
  origin: point.optional(),
  destination: point.optional(),
  boardingBufferMin: z.number().int().min(10).max(180).default(30),
  departureTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  maxWalkM: z.number().int().min(100).max(10000).default(1400),
  wheelchair: z.boolean().default(false),
  includeFirstMile: z.boolean().optional(),
  includeLastMile: z.boolean().optional(),
});
export const searchSchema = z.object({
  from: z.string().trim().min(1).max(200),
  to: z.string().trim().min(1).max(200),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(
      (d) =>
        Number.isFinite(Date.parse(d + "T00:00:00Z")) &&
        new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d,
    ),
  travelClass: z
    .string()
    .regex(/^[A-Z0-9]{1,5}$/)
    .default("3A"),
  quota: z
    .string()
    .regex(/^[A-Z]{1,4}$/)
    .default("GN"),
  maxHubs: z.number().int().min(1).max(30).default(6),
  maxConnections: z
    .union([z.literal(1), z.literal(2), z.literal(3)])
    .default(2),
  page: z.number().int().min(1).max(10000).default(1),
  pageSize: z.number().int().min(1).max(20).default(10),
  modes: z
    .array(z.enum(["train", "bus", "flight"]))
    .min(1)
    .max(3)
    .default(["train", "bus"]),
  sort: z.enum(["best", "cheapest", "fastest", "fewestChanges"]).optional(),
  connections: z
    .enum(["any", "direct", "oneChange", "twoChanges", "threeChanges"])
    .optional(),
  confirmedOnly: z.boolean().optional(),
  departure: z
    .enum(["any", "morning", "afternoon", "evening", "night"])
    .optional(),
  arrival: z
    .enum(["any", "morning", "afternoon", "evening", "night"])
    .optional(),
  maxFare: z.number().nonnegative().nullable().optional(),
  maxDuration: z.number().positive().nullable().optional(),
  transport: z.enum(["any", "train", "bus", "flight", "mixed"]).optional(),
  door: doorSchema.optional(),
});
export type SearchInput = z.infer<typeof searchSchema>;
export type SearchEvent = { step: number; detail: string; at: string };
export type SearchJob = {
  status: "queued" | "running" | "complete" | "failed";
  input: SearchInput;
  events: SearchEvent[];
  result?: SearchResponse;
  error?: string;
};
export async function createSearch(owner: string, body: unknown) {
  const input = searchSchema.parse(body);
  if (
    input.from.toLowerCase() === input.to.toLowerCase() &&
    !input.door?.origin
  )
    throw new Error(
      "Choose different intercity endpoints or provide exact local points.",
    );
  const active = (await listRecords<SearchJob>(owner, "search")).filter(
    (r) =>
      ["queued", "running"].includes(r.value.status) &&
      Date.now() - Date.parse(r.updatedAt) < 120000,
  );
  if (active.length >= 2)
    throw new Error(
      "Two searches are already running. Wait for one to finish.",
    );
  return putRecord(
    newRecord<SearchJob>(
      "search",
      owner,
      { status: "queued", input, events: [] },
      24 * 3600000,
    ),
  );
}
export async function executeSearch(
  id: string,
  owner: string,
  runner: typeof runJourneySearch = runJourneySearch,
) {
  let record = await readRecord<SearchJob>(id, owner, "search");
  if (!record || !["queued", "running"].includes(record.value.status)) return;
  record = await putRecord(
    {
      ...record,
      version: record.version + 1,
      updatedAt: new Date().toISOString(),
      value: { ...record.value, status: "running" },
    },
    record.version,
  );
  let current: Stored<SearchJob> = record;
  let chain = Promise.resolve();
  let done = false;
  const progress = (p: { step: number; detail: string }) => {
    if (done) return;
    chain = chain.then(async () => {
      current = await putRecord(
        {
          ...current,
          version: current.version + 1,
          updatedAt: new Date().toISOString(),
          value: {
            ...current.value,
            events: [
              ...current.value.events,
              { ...p, at: new Date().toISOString() },
            ].slice(-50),
          },
        },
        current.version,
      );
    });
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const input = current.value.input;
    const observations: ProviderOutcome[] = [];
    const result = await Promise.race([
      withProviderObservations(
        () =>
          runner({
            ...input,
            onProgress: progress,
          } as JourneySearchParams),
        observations,
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Search exceeded its 60-second budget. Try fewer connections.",
              ),
            ),
          60000,
        );
      }),
    ]);
    for (const provider of [
      ...new Set(
        observations
          .filter((o) => ["unavailable", "rate_limited"].includes(o.status))
          .map((o) => o.provider),
      ),
    ])
      result.warnings = [
        ...(result.warnings || []),
        `${provider} could not complete part of this search. Missing results do not establish that no service exists.`,
      ];
    const unsupported = [
      ...new Set(
        observations
          .filter(
            (o) =>
              o.provider === "erail" && o.status === "unsupported" && o.message,
          )
          .map((o) => o.message!),
      ),
    ];
    result.warnings = [...(result.warnings || []), ...unsupported];
    done = true;
    await chain;
    result.searchId = id;
    if (result.results) {
      const all = new Set([
        ...result.results.all,
        ...(result.overviewJourneys ?? []),
        result.results.bestOverall,
        result.results.fastest,
        result.results.easiest,
        result.results.mostReliable,
        ...result.results.alternatives,
        ...result.results.confirmedOnly,
        ...(result.results.cheapest ? [result.results.cheapest] : []),
      ]);
      for (const j of all) {
        j.searchId = id;
        j.journeyId = journeyIdentity(j);
      }
    }
    if (input.modes.includes("flight"))
      result.warnings = [
        ...(result.warnings || []),
        "Flights are unavailable until a live flight provider is configured.",
      ];
    if (input.modes.includes("bus") && !busSearchEnabled())
      result.warnings = [
        ...(result.warnings || []),
        "Intercity bus search is disabled by server configuration (BUS_SEARCH_ENABLED=0).",
      ];
    await putRecord(
      {
        ...current,
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
        value: { ...current.value, status: "complete", result },
      },
      current.version,
    );
  } catch (error) {
    done = true;
    await chain.catch(() => {});
    await putRecord(
      {
        ...current,
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
        value: {
          ...current.value,
          status: "failed",
          error: error instanceof Error ? error.message : "Search unavailable",
        },
      },
      current.version,
    );
  } finally {
    clearTimeout(timer);
  }
}

/** A crashed or externally timed-out search process must not leave a job running forever. */
export async function failInterruptedSearch(
  id: string,
  owner: string,
  reason: string,
) {
  const record = await readRecord<SearchJob>(id, owner, "search");
  if (!record || !["queued", "running"].includes(record.value.status)) return;
  await putRecord(
    {
      ...record,
      version: record.version + 1,
      updatedAt: new Date().toISOString(),
      value: { ...record.value, status: "failed", error: reason },
    },
    record.version,
  );
}
