/**
 * s.erail.in/getvalue — seat availability + fare data.
 *
 * The RESPONSE format below is reverse-engineered from a real sample the
 * user captured (not guessed) — the parser here is tested against that
 * literal sample in scripts/test-avl-parser.ts.
 *
 * The REQUEST format is now CONFIRMED — captured directly from a real
 * browser session against erail.in (see buildAvlRequest below). Body is
 * JSON: {"Action":"AVL_Data","Data":"key1~key2~key1_f~key2_f~..."}. Note
 * that fare data for a leg only comes back if you also request the
 * "<key>_f" variant alongside the plain key — buildAvlRequest() does this
 * automatically for every key passed in.
 *
 * Response shape (confirmed from sample):
 *   { "action": "AVL_Data", "data": "301^AVL_Response~KEY^STATUS^NUMS~..." }
 *
 * Within `data`, segments are '~'-separated. Each segment is '^'-separated:
 *   - Availability entry: KEY ^ STATUS ^ NUMS
 *       KEY  = "<trainNo>_<from>_<to>_<class>_<quota>_<D-M>"
 *              e.g. "12908_NZM_BDTS_1A_GN_17-8"
 *       STATUS = "NOT AVAILABLE" | "AVAILABLE 14" | "GNWL4/WL1" |
 *                 "RLWL3/WL3" | "PQWL26/WL14" | "REGRET/GNWL12" | ...
 *       NUMS = two dash-separated numbers, meaning unconfirmed
 *              (kept as raw string, not parsed further)
 *   - Fare entry: KEY ends in "_f", e.g. "12908_NZM_BDTS_1A_GN_17-8_f"
 *       VALUE1 = underscore-separated numeric fields. Field semantics are
 *       NOT officially documented; index 8 is used here as an estimated
 *       all-in fare based on pattern-matching the sample (it's
 *       consistently the largest early-position number, e.g. 3970 for a
 *       1A fare where the base was 3646). Treat `estimatedFare` as
 *       approximate, and keep `raw` around so you can re-derive a better
 *       formula once you can cross-check against a real booking.
 */

export type AvlStatusCategory =
  "AVAILABLE" | "WAITLIST" | "RAC" | "NOT_AVAILABLE" | "REGRET" | "UNKNOWN";

export interface AvlAvailability {
  key: string;
  category: AvlStatusCategory;
  /** Seats available (AVAILABLE n) or waitlist position (n in "GNWL n"), if parseable. */
  count: number | null;
  rawStatus: string;
  rawNums: string;
  observedAt?: string;
}

export interface AvlFare {
  key: string; // without the trailing "_f"
  estimatedFare: number | null;
  raw: string[];
}

export interface AvlParsedResponse {
  availability: Map<string, AvlAvailability>;
  fares: Map<string, AvlFare>;
  coverage?: {
    requested: number;
    returned: number;
    requests: number;
    failedRequests: number;
    complete: boolean;
  };
}

/** Builds the key erail.in/s.erail.in uses to identify a specific train+leg+class+quota+date. */
export function buildAvlKey(
  trainNo: string,
  from: string,
  to: string,
  travelClass: string,
  quota: string,
  date: { day: number; month: number }, // month is 1-indexed (e.g. August = 8)
): string {
  return `${trainNo}_${from}_${to}_${travelClass}_${quota}_${date.day}-${date.month}`;
}

/** 'YYYY-MM-DD' -> { day, month } with no leading zeros, matching the sample key format. */
export function toAvlDate(isoDate: string): { day: number; month: number } {
  const [, mm, dd] = isoDate.split("-").map(Number);
  return { day: dd, month: mm };
}

function classifyStatus(status: string): {
  category: AvlStatusCategory;
  count: number | null;
} {
  const s = status.trim().toUpperCase();
  if (s === "NOT AVAILABLE") return { category: "NOT_AVAILABLE", count: null };
  if (s.startsWith("AVAILABLE")) {
    const m = s.match(/AVAILABLE\s+(\d+)/);
    const count = m ? Number(m[1]) : null;
    return { category: count === 0 ? "NOT_AVAILABLE" : "AVAILABLE", count };
  }
  if (s.startsWith("REGRET")) return { category: "REGRET", count: null };
  if (s.includes("RAC")) {
    const m = s.match(/RAC\s*(\d+)?/);
    return { category: "RAC", count: m && m[1] ? Number(m[1]) : null };
  }
  if (s.includes("WL")) {
    // e.g. "GNWL4/WL1", "RLWL3/WL3", "PQWL26/WL14" - take the final /WLn as the position
    const m = s.match(/WL(\d+)(?!.*WL\d)/);
    return { category: "WAITLIST", count: m ? Number(m[1]) : null };
  }
  return { category: "UNKNOWN", count: null };
}

export function parseAvlResponse(rawDataField: string): AvlParsedResponse {
  const availability = new Map<string, AvlAvailability>();
  const fares = new Map<string, AvlFare>();

  const segments = rawDataField.split("~").filter((s) => s.length > 0);

  for (const segment of segments) {
    if (segment.startsWith("301^AVL_Response") || segment === "301") continue; // header segment

    const parts = segment.split("^");
    if (parts.length < 2) continue;
    const [key, value1, value2] = parts;

    if (key.endsWith("_f")) {
      const baseKey = key.slice(0, -2);
      const fields = value1.split("_");
      const estimatedFare =
        fields.length > 8 && !Number.isNaN(Number(fields[8]))
          ? Number(fields[8])
          : null;
      fares.set(baseKey, { key: baseKey, estimatedFare, raw: fields });
    } else {
      const { category, count } = classifyStatus(value1);
      availability.set(key, {
        key,
        category,
        count,
        rawStatus: value1,
        rawNums: value2 ?? "",
      });
    }
  }

  return { availability, fares };
}

/**
 * Confirmed via a captured real request (browser DevTools -> Network ->
 * Copy as fetch on erail.in). Key details that differed from the earlier
 * guess:
 *   - Body is JSON, not form-urlencoded: {"Action":"AVL_Data","Data":"..."}
 *   - Data is '~'-joined (not '|'), with a trailing '~'
 *   - For every leg you want fare data on, you must ALSO include a
 *     "<key>_f" entry in Data — the plain key alone only gets you
 *     availability, not fare.
 *   - Referer: https://erail.in/ is sent; keeping it in case the server
 *     checks it.
 */
export function buildAvlRequest(keys: string[]): {
  url: string;
  init: RequestInit;
} {
  const withFareVariants = keys.flatMap((k) => [k, `${k}_f`]);
  const data = withFareVariants.join("~") + "~";

  return {
    url: "https://s.erail.in/getvalue",
    init: {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        referer: "https://erail.in/",
      },
      body: JSON.stringify({ Action: "AVL_Data", Data: data }),
    },
  };
}

/** Bounded batches preserve successful seat observations when another batch times out.
 * Only timetable candidates are cached; every invocation makes fresh seat requests. */
export async function fetchAvailability(
  keys: string[],
  options: {
    batchSize?: number;
    concurrency?: number;
    budgetMs?: number;
    maxRequests?: number;
  } = {},
): Promise<AvlParsedResponse> {
  const unique = [...new Set(keys)],
    availability = new Map<string, AvlAvailability>(),
    fares = new Map<string, AvlFare>();
  const batchSize = Math.max(1, Math.min(200, options.batchSize ?? 200));
  const concurrency = Math.max(1, Math.min(3, options.concurrency ?? 3));
  const maxRequests = Math.max(1, Math.min(40, options.maxRequests ?? 40));
  const budget = Math.max(1, Math.min(15000, options.budgetMs ?? 15000));
  const started = Date.now(),
    signal = AbortSignal.timeout(budget);
  let cursor = 0,
    requests = 0,
    failedRequests = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.ceil(unique.length / batchSize)) },
      async () => {
        while (
          cursor < unique.length &&
          requests < maxRequests &&
          !signal.aborted
        ) {
          const batch = unique.slice(cursor, cursor + batchSize);
          cursor += batchSize;
          requests++;
          try {
            const { url, init } = buildAvlRequest(batch);
            const response = await fetch(url, { ...init, signal });
            if (!response.ok)
              throw new Error(`Availability HTTP ${response.status}`);
            const json = await response.json();
            if (typeof json.data !== "string")
              throw new Error("Invalid availability response");
            const parsed = parseAvlResponse(json.data),
              observedAt = new Date().toISOString();
            for (const key of batch) {
              const seat = parsed.availability.get(key),
                fare = parsed.fares.get(key);
              if (seat) availability.set(key, { ...seat, observedAt });
              if (fare) fares.set(key, fare);
            }
          } catch {
            failedRequests++;
          }
        }
      },
    ),
  );
  const coverage = {
    requested: unique.length,
    returned: availability.size,
    requests,
    failedRequests,
    complete: availability.size === unique.length,
  };
  console.log(
    `[erail availability] ${coverage.returned}/${coverage.requested} keys in ${requests} bounded requests; ${Date.now() - started}ms; ${failedRequests} failed`,
  );
  return { availability, fares, coverage };
}
