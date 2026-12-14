import type { AnnotatedJourney } from "./availability";

export type JourneySeatStatus =
  "available" | "rac" | "waitlist" | "unknown" | "unavailable";
export type JourneySort = "best" | "cheapest" | "fastest" | "fewestChanges";
const SEAT_ORDER: Record<JourneySeatStatus, number> = {
  available: 0,
  rac: 1,
  waitlist: 2,
  unknown: 3,
  unavailable: 4,
};
export const SEAT_LABEL: Record<JourneySeatStatus, string> = {
  available: "Seats available on every leg",
  rac: "RAC on one or more legs",
  waitlist: "Waitlisted on one or more legs",
  unknown: "Seat availability incomplete",
  unavailable: "Unavailable on one or more legs",
};
/** Classify the weakest intercity leg. A legacy boolean cannot establish seat availability. */
export function journeySeatStatus(
  j: Pick<AnnotatedJourney, "legs">,
): JourneySeatStatus {
  if (!j.legs.length) return "unknown";
  let status: JourneySeatStatus = "available";
  for (const leg of j.legs) {
    const a = leg.availability;
    const next: JourneySeatStatus =
      leg.isGap || leg.source === "mock"
        ? "unknown"
        : a?.category === "AVAILABLE"
          ? a.count !== null && a.count <= 0
            ? "unavailable"
            : "available"
          : a?.category === "RAC"
            ? "rac"
            : a?.category === "WAITLIST"
              ? "waitlist"
              : a?.category === "NOT_AVAILABLE" || a?.category === "REGRET"
                ? "unavailable"
                : "unknown";
    if (SEAT_ORDER[next] > SEAT_ORDER[status]) status = next;
  }
  return status;
}
export const seatPriority = (j: Pick<AnnotatedJourney, "legs">) =>
  SEAT_ORDER[journeySeatStatus(j)];
export const physicalChanges = (j: AnnotatedJourney) =>
  j.legs
    .slice(1)
    .reduce(
      (n, leg, i) =>
        n +
        Number(
          !(
            leg.isSameTrainSplit &&
            leg.trainNo === j.legs[i].trainNo &&
            (j.legs[i].deboardingStation || j.legs[i].to) ===
              (leg.boardingStation || leg.from)
          ),
        ),
      0,
    );
export const journeyDuration = (j: AnnotatedJourney) =>
  j.doorDurationMin ?? j.totalDurationMin;
const localGrade = (j: AnnotatedJourney) =>
  ({ supported: 0, estimated: 1, incomplete: 2, infeasible: 3 })[
    j.connectionSupport || "incomplete"
  ];
/** Physical stations and dated legs distinguish separate tickets on the same train. */
export function journeySignature(j: Pick<AnnotatedJourney, "legs">): string {
  return JSON.stringify(
    j.legs.map((l) => [
      l.mode,
      l.trainNo,
      l.from,
      l.to,
      l.boardingStation,
      l.deboardingStation,
      l.depAbsMin,
      l.arrAbsMin,
    ]),
  );
}
export interface SeatSummary {
  available: number;
  rac: number;
  waitlist: number;
  unknown: number;
  unavailable: number;
  infeasible: number;
  total: number;
  checkedAt?: string;
}
export function summarizeSeats(journeys: AnnotatedJourney[]): SeatSummary {
  const summary: SeatSummary = {
    available: 0,
    rac: 0,
    waitlist: 0,
    unknown: 0,
    unavailable: 0,
    infeasible: 0,
    total: journeys.length,
  };
  let oldest = Infinity;
  for (const j of journeys) {
    if (j.connectionSupport === "infeasible") summary.infeasible++;
    else summary[journeySeatStatus(j)]++;
    for (const leg of j.legs) {
      if (!leg.availability || !leg.observedAt) continue;
      const observed = Date.parse(leg.observedAt);
      if (Number.isFinite(observed)) oldest = Math.min(oldest, observed);
    }
  }
  if (Number.isFinite(oldest))
    summary.checkedAt = new Date(oldest).toISOString();
  return summary;
}
export interface RankedResults {
  bestOverall: AnnotatedJourney;
  cheapest: AnnotatedJourney | null;
  fastest: AnnotatedJourney;
  easiest: AnnotatedJourney;
  mostReliable: AnnotatedJourney;
  confirmedOnly: AnnotatedJourney[];
  all: AnnotatedJourney[];
  alternatives: AnnotatedJourney[];
}
/** Availability is a strict group, never a score bonus that price or speed can outweigh.
 * Impossible connections are always last. User sort applies within each seat group. */
export function rankJourneys(
  journeys: AnnotatedJourney[],
  sort: JourneySort = "best",
): RankedResults | null {
  if (!journeys.length) return null;
  const maxDuration = journeys.reduce(
    (max, j) => Math.max(max, journeyDuration(j)),
    1,
  );
  const maxFare = journeys.reduce(
    (max, j) => Math.max(max, j.totalFare ?? 0),
    1,
  );
  const values = new Map(
    journeys.map((j) => [
      j,
      {
        seat: seatPriority(j),
        grade: localGrade(j),
        changes: physicalChanges(j),
        duration: journeyDuration(j),
        score:
          (journeyDuration(j) / maxDuration) * 0.45 +
          (j.totalFare === null ? 0.5 : j.totalFare / maxFare) * 0.35 +
          physicalChanges(j) * 0.1,
      },
    ]),
  );
  const metric = (a: AnnotatedJourney, b: AnnotatedJourney) => {
    const x = values.get(a)!,
      y = values.get(b)!;
    return sort === "cheapest"
      ? (a.totalFare ?? Infinity) - (b.totalFare ?? Infinity)
      : sort === "fastest"
        ? x.duration - y.duration
        : sort === "fewestChanges"
          ? x.changes - y.changes
          : x.score - y.score;
  };
  const all = [...journeys].sort((a, b) => {
    const x = values.get(a)!,
      y = values.get(b)!;
    return (
      Number(x.grade === 3) - Number(y.grade === 3) ||
      x.seat - y.seat ||
      x.grade - y.grade ||
      metric(a, b) ||
      x.duration - y.duration ||
      x.changes - y.changes ||
      (a.totalFare ?? Infinity) - (b.totalFare ?? Infinity)
    );
  });
  const bestOverall = all[0],
    best = values.get(bestOverall)!;
  // Highlights come from the leading seat group; none can promote a waitlisted shortcut.
  const pool = all.filter((j) => {
    const v = values.get(j)!;
    return (v.grade === 3) === (best.grade === 3) && v.seat === best.seat;
  });
  const fastest = pool.reduce((a, b) =>
    journeyDuration(b) < journeyDuration(a) ? b : a,
  );
  const easiest = pool.reduce((a, b) =>
    physicalChanges(b) < physicalChanges(a) ? b : a,
  );
  const withFare = pool.filter((j) => j.totalFare !== null);
  const cheapest = withFare.length
    ? withFare.reduce((a, b) => (b.totalFare! < a.totalFare! ? b : a))
    : null;
  const confirmedOnly = all.filter(
    (j) => values.get(j)!.seat === 0 && values.get(j)!.grade !== 3,
  );
  const alternatives: AnnotatedJourney[] = [],
    seen = new Set<string>();
  for (const j of all) {
    if (j === bestOverall) continue;
    const key = JSON.stringify(j.legs.map((l) => l.trainNo));
    if (seen.has(key)) continue;
    seen.add(key);
    alternatives.push(j);
    if (alternatives.length === 4) break;
  }
  return {
    bestOverall,
    cheapest,
    fastest,
    easiest,
    mostReliable: confirmedOnly[0] ?? bestOverall,
    confirmedOnly,
    all,
    alternatives,
  };
}

/** Explain observed seats without treating a timetable or waitlist as a bookable seat. */
export function buildNarrative(
  ranked: RankedResults | null,
  directCount: number,
  viaHubCount: number,
  structuralCount = 0,
  availableCount = 0,
  partialCount = 0,
  twoHubCount = 0,
  threeHubCount = 0,
): { headline: string; detail: string } {
  if (!ranked) {
    if (structuralCount > 0 && availableCount === 0)
      return {
        headline: "No journeys match your current filters.",
        detail:
          "Remove the available-seats-only filter, change class or quota, or widen the departure and connection limits to see alternatives.",
      };
    if (partialCount > 0)
      return {
        headline: `No complete journey found; ${partialCount} services cover part of the route.`,
        detail:
          "Partial matches need another service to complete the journey. Try more junctions or a different date.",
      };
    return {
      headline: "No complete journey found for this search.",
      detail:
        "Try nearby terminals, another date or a wider junction search. Provider coverage may be incomplete.",
    };
  }
  const summary = summarizeSeats(ranked.all);
  const connecting = viaHubCount + twoHubCount + threeHubCount;
  if (summary.available)
    return {
      headline: `${summary.available} journey${summary.available === 1 ? " has" : "s have"} seats available on every leg.`,
      detail: `Available-seat journeys appear first, across ${directCount} direct and ${connecting} connecting candidates. Check each ticket with the booking provider before purchasing.`,
    };
  if (summary.rac)
    return {
      headline: "No all-available journey found; RAC options appear first.",
      detail:
        "RAC is shown separately from an available seat. Try another class, quota or a wider junction search for more combinations.",
    };
  if (summary.waitlist)
    return {
      headline:
        "No all-available or RAC journey found; these options include waitlisted legs.",
      detail:
        "A waitlisted connection does not establish a usable seat. Change class, quota or search depth, or refresh the latest observations.",
    };
  return {
    headline: summary.unknown
      ? "Routes found, but no complete seat availability is established."
      : "No available-seat journey found in these results.",
    detail:
      "Unknown and unavailable legs stay visible as alternatives. Refresh availability or try another class, date or junction search.",
  };
}
