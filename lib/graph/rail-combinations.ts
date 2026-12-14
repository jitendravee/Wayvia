import type { JourneyCandidate, Leg } from "./types";
import {
  nextDepartureOffset,
  runsOnBoardingDate,
} from "../journey/service-date";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";

export type RailTemplate = Omit<Leg, "depAbsMin" | "arrAbsMin">;
export type ConnectionGroup = {
  stages: RailTemplate[][];
  hub: string;
  hub2?: string;
  hub3?: string;
  hubSource?: JourneyCandidate["hubSource"];
};
export type CombinationStats = {
  examined: number;
  retained: number;
  limited: boolean;
};
const minutes = (time: string) => {
  const [h, m] = time.replace(".", ":").split(":").map(Number);
  return h * 60 + (m || 0);
};
function dated(
  raw: RailTemplate,
  date: string,
  previous: Leg | undefined,
  buffer: number,
  maxTransfer: number,
): Leg | undefined {
  const offset = previous
    ? nextDepartureOffset(previous.arrAbsMin, minutes(raw.departure), buffer)
    : 0;
  const departure = offset * 1440 + minutes(raw.departure),
    arrival = departure + minutes(raw.travelTime);
  if (
    !Number.isFinite(departure) ||
    !Number.isFinite(arrival) ||
    arrival <= departure
  )
    return;
  if (previous && departure - previous.arrAbsMin > maxTransfer) return;
  if (!runsOnBoardingDate(raw.runningDays, date, departure)) return;
  return { ...raw, depAbsMin: departure, arrAbsMin: arrival };
}
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** Each lane walks a coprime permutation of the downstream Cartesian indices.
 * This visits each combination once if exhausted and spreads limited work across
 * middle/last services rather than spending it all on the first middle train. */
function* lane(
  group: ConnectionGroup,
  date: string,
  first: RailTemplate,
  buffer: number,
  maxTransfer: number,
): Generator<JourneyCandidate | undefined> {
  const start = dated(first, date, undefined, buffer, maxTransfer);
  if (!start) {
    yield undefined;
    return;
  }
  const stages = group.stages.slice(1),
    sizes = stages.map((s) => s.length),
    total = sizes.reduce((a, b) => a * b, 1);
  if (!total || !Number.isSafeInteger(total)) return;
  let stride = (sizes.at(-1) || 1) + 1;
  while (gcd(stride, total) !== 1) stride++;
  let offset = 0;
  for (const c of first.trainNo + group.hub + (group.hub2 || ""))
    offset = (offset * 31 + c.charCodeAt(0)) % total;
  for (
    let k = 0, index = offset;
    k < total;
    k++, index = (index + stride) % total
  ) {
    const indices: number[] = [];
    let code = index;
    for (let i = sizes.length - 1; i >= 0; i--) {
      indices[i] = code % sizes[i];
      code = Math.floor(code / sizes[i]);
    }
    const legs = [start];
    let valid = true;
    for (let i = 0; i < stages.length; i++) {
      const leg = dated(
        stages[i][indices[i]],
        date,
        legs.at(-1),
        buffer,
        maxTransfer,
      );
      if (!leg) {
        valid = false;
        break;
      }
      legs.push(leg);
    }
    yield valid
      ? {
          legs,
          hub: group.hub,
          hub2: group.hub2,
          hub3: group.hub3,
          hubSource: group.hubSource,
        }
      : undefined;
  }
}
/** Round-robin by hub chain AND initial service. Keep a bounded, diverse candidate
 * set rather than materializing a Cartesian product containing millions of objects.
 * Direct services/special ticket splits are handled separately and are never capped here. */
export async function collectRailConnections(
  groups: ConnectionGroup[],
  date: string,
  buffer: number,
  maxTransfer: number,
  options: {
    maxCandidates?: number;
    maxExpansions?: number;
    onStats?: (stats: CombinationStats) => void;
  } = {},
): Promise<JourneyCandidate[]> {
  const cap = options.maxCandidates ?? 6000,
    work = options.maxExpansions ?? 150000;
  const active: (Generator<JourneyCandidate | undefined> | undefined)[] =
    groups.flatMap((g) =>
      g.stages[0].map((first) => lane(g, date, first, buffer, maxTransfer)),
    );
  const results: JourneyCandidate[] = [],
    seen = new Set<string>();
  let examined = 0,
    remaining = active.length;
  while (remaining && results.length < cap && examined < work) {
    for (
      let i = 0;
      i < active.length && results.length < cap && examined < work;
      i++
    ) {
      const iterator = active[i];
      if (!iterator) continue;
      const step = iterator.next();
      examined++;
      if (step.done) {
        active[i] = undefined;
        remaining--;
      } else if (step.value) {
        const key = JSON.stringify(
          step.value.legs.map((l) => [
            l.trainNo,
            l.from,
            l.to,
            l.depAbsMin,
            l.arrAbsMin,
          ]),
        );
        if (!seen.has(key)) {
          seen.add(key);
          results.push(step.value);
        }
      }
      if (examined % 512 === 0) await yieldToEventLoop();
    }
  }
  options.onStats?.({
    examined,
    retained: results.length,
    limited: remaining > 0,
  });
  return results;
}
