import type { Leg } from "../graph/types";
import type { Place } from "../places/model";
import { rankedPlaceNeighbors } from "../places/graph";
import { providerSearch } from "../transport/outcomes";
import { recordProviderObservation } from "../transport/observations";
import { dateAtOffset } from "./service-date";
import type { SearchFilters } from "./filters";
import {
  canConnect,
  withinBudget,
  withinDuration,
  withinDepartureWindow,
  withinArrivalWindow,
} from "./connectionValidator";

export interface JourneyPath {
  legs: Leg[];
}
interface Dependencies {
  search: typeof providerSearch;
  neighbors: typeof rankedPlaceNeighbors;
}
const defaults: Dependencies = {
  search: providerSearch,
  neighbors: rankedPlaceNeighbors,
};
const identity = (legs: Leg[]) =>
  legs
    .map((l) => [l.mode, l.trainNo, l.from, l.to, l.depAbsMin].join(":"))
    .join("|");

/** Keep different times and modes represented; train-only discovery runs separately. */
function sample(legs: Leg[], limit = 16): Leg[] {
  const sorted = [...legs].sort(
    (a, b) => a.depAbsMin - b.depAbsMin || a.arrAbsMin - b.arrAbsMin,
  );
  if (sorted.length <= limit) return sorted;
  return Array.from(
    { length: limit },
    (_, i) => sorted[Math.floor((i * (sorted.length - 1)) / (limit - 1))],
  );
}

/**
 * Bounded mode-aware search: direct buses, one-hub mode pairs, then
 * two-hub mode triples. Never spend the mixed-mode budget on train-only
 * paths or prune a bus prefix because a train reached the city sooner.
 * Every onward edge is requested on its actual feasible boarding date.
 */
export async function multimodalGraphSearch(
  origin: Place,
  destination: Place,
  date: string,
  filters: SearchFilters,
  deps = defaults,
): Promise<JourneyPath[]> {
  const modes = [...new Set(filters.modes)].filter((m) => m !== "flight");
  if (!modes.includes("bus")) return [];
  const started = Date.now(),
    edgeCache = new Map<string, Promise<Leg[]>>();
  let busRequests = 0,
    limited = false;
  const groups = new Map<string, Map<string, JourneyPath>>();
  const maxWait = filters.maxTransferMin ?? 720;
  const effective = { ...filters, maxTransferMin: maxWait };
  const cost = (legs: Leg[]) =>
    legs.every((l) => l.precomputed?.fare != null)
      ? legs.reduce((total, l) => total + l.precomputed!.fare!, 0)
      : null;
  const allowed = (legs: Leg[], final = false) => {
    if (!legs.length || !withinDepartureWindow(legs[0], effective))
      return false;
    if (
      !withinBudget(cost(legs), effective) ||
      !withinDuration(legs.at(-1)!.arrAbsMin - legs[0].depAbsMin, effective)
    )
      return false;
    if (!legs.every((l, i) => !i || canConnect(legs[i - 1], l, effective)))
      return false;
    return !final || withinArrivalWindow(legs.at(-1)!, effective);
  };
  const append = (legs: Leg[]) => {
    if (!legs.some((l) => l.mode === "bus") || !allowed(legs, true)) return;
    const key = legs.map((l) => l.mode).join("+");
    const group = groups.get(key) ?? new Map<string, JourneyPath>();
    const cap = legs.length === 1 ? 500 : legs.length === 2 ? 100 : 24;
    if (group.size < cap) group.set(identity(legs), { legs });
    else limited = true;
    groups.set(key, group);
  };
  async function edge(
    from: Place,
    to: Place,
    mode: Leg["mode"],
    offset: number,
  ): Promise<Leg[]> {
    const key = [from.id, to.id, mode, offset].join("|");
    const hit = edgeCache.get(key);
    if (hit) return hit;
    if (
      offset < 0 ||
      offset > 7 ||
      edgeCache.size >= 56 ||
      (mode === "bus" && busRequests >= 18) ||
      Date.now() - started > 22_000
    ) {
      limited = true;
      return [];
    }
    if (mode === "bus") busRequests++;
    const request = deps
      .search(mode, from, to, dateAtOffset(date, offset), {
        transferBufferMin: effective.transferBufferMin,
      })
      .then((legs) =>
        legs.map((l) => ({
          ...l,
          depAbsMin: l.depAbsMin + offset * 1440,
          arrAbsMin: l.arrAbsMin + offset * 1440,
        })),
      )
      .catch(() => [] as Leg[]);
    edgeCache.set(key, request);
    return request;
  }
  function days(prefix: Leg[]) {
    const earliest = prefix.at(-1)!.arrAbsMin + effective.transferBufferMin;
    const first = Math.floor(earliest / 1440),
      last = Math.floor((prefix.at(-1)!.arrAbsMin + maxWait) / 1440);
    return [...new Set([first, last])].filter((d) => d >= 0 && d <= 7);
  }
  async function follow(
    prefix: Leg[],
    from: Place,
    to: Place,
    mode: Leg["mode"],
  ) {
    const lists = await Promise.all(
      days(prefix).map((day) => edge(from, to, mode, day)),
    );
    return sample(lists.flat().filter((l) => allowed([...prefix, l])));
  }

  // Direct inventory is preserved in full up to a separately disclosed cap.
  for (const leg of await edge(origin, destination, "bus", 0)) append([leg]);
  if (filters.maxConnections > 0) {
    const hubs = deps
      .neighbors(origin, destination, 3)
      .filter((p) => p.id !== origin.id && p.id !== destination.id)
      .slice(0, 3);
    const first = new Map<string, Leg[]>();
    await Promise.all(
      hubs.flatMap((hub) =>
        modes.map(async (mode) => {
          first.set(
            hub.id + "|" + mode,
            sample(
              (await edge(origin, hub, mode, 0)).filter((l) => allowed([l])),
            ),
          );
        }),
      ),
    );
    // A bus->train prefix and a train->bus prefix have independent groups.
    for (const hub of hubs) {
      await Promise.all(
        modes.flatMap((a) =>
          modes
            .filter((b) => a !== "train" || b !== "train")
            .map(async (b) => {
              for (const leg of first.get(hub.id + "|" + a) ?? []) {
                for (const tail of await follow([leg], hub, destination, b))
                  append([leg, tail]);
              }
            }),
        ),
      );
    }
    if (filters.maxConnections >= 2) {
      for (const a of hubs)
        for (const b of hubs) {
          if (a.id === b.id) continue;
          for (const m1 of modes)
            for (const m2 of modes) {
              const prefixes: Leg[][] = [];
              for (const firstLeg of sample(
                first.get(a.id + "|" + m1) ?? [],
                6,
              )) {
                for (const middle of await follow([firstLeg], a, b, m2))
                  prefixes.push([firstLeg, middle]);
              }
              // Preserve a spread of arrival times within each mode sequence.
              prefixes.sort(
                (x, y) => x.at(-1)!.arrAbsMin - y.at(-1)!.arrAbsMin,
              );
              const chosen =
                prefixes.length <= 8
                  ? prefixes
                  : Array.from(
                      { length: 8 },
                      (_, i) =>
                        prefixes[Math.floor((i * (prefixes.length - 1)) / 7)],
                    );
              for (const m3 of modes) {
                if (m1 === "train" && m2 === "train" && m3 === "train")
                  continue;
                for (const prefix of chosen) {
                  for (const tail of await follow(prefix, b, destination, m3))
                    append([...prefix, tail]);
                }
              }
            }
        }
    }
  }
  const paths = [...groups.values()].flatMap((g) => [...g.values()]);
  if (limited)
    recordProviderObservation({
      provider: "multimodal exploration",
      mode: "bus",
      status: "unavailable",
      count: paths.length,
      observedAt: new Date().toISOString(),
      message:
        "Mixed-route exploration reached its bounded request or combination budget; more connections may exist.",
    });
  return paths;
}
