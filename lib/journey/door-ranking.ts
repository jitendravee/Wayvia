import type { AnnotatedJourney } from "../availability";
import { rankJourneys } from "../score";
const grade = (j: AnnotatedJourney) =>
  ({ supported: 0, estimated: 1, incomplete: 2, infeasible: 3 })[
    j.connectionSupport || "incomplete"
  ];
const duration = (j: AnnotatedJourney) =>
  j.doorDurationMin ?? j.totalDurationMin;
export function rankDoorJourneys(journeys: AnnotatedJourney[], sort = "best") {
  const ranked = rankJourneys(journeys);
  if (!ranked) return null;
  const metric = (a: AnnotatedJourney, b: AnnotatedJourney) =>
    sort === "cheapest"
      ? (a.totalFare ?? Infinity) - (b.totalFare ?? Infinity)
      : sort === "fewestChanges"
        ? a.connections - b.connections
        : sort === "fastest"
          ? duration(a) - duration(b)
          : Number(b.fullyConfirmed) - Number(a.fullyConfirmed) ||
            duration(a) +
              a.connections * 20 -
              (duration(b) + b.connections * 20);
  ranked.all.sort(
    (a, b) => grade(a) - grade(b) || metric(a, b) || duration(a) - duration(b),
  );
  ranked.bestOverall = ranked.all[0];
  const feasible = ranked.all.filter((j) => grade(j) < 2),
    pool = feasible.length ? feasible : ranked.all.filter((j) => grade(j) < 3);
  const options = pool.length ? pool : ranked.all;
  ranked.fastest = [...options].sort((a, b) => duration(a) - duration(b))[0];
  ranked.easiest = [...options].sort(
    (a, b) => a.connections - b.connections || duration(a) - duration(b),
  )[0];
  ranked.cheapest =
    [...options]
      .filter((j) => j.totalFare !== null)
      .sort((a, b) => a.totalFare! - b.totalFare!)[0] || null;
  ranked.mostReliable =
    options.find((j) => j.fullyConfirmed) || ranked.bestOverall;
  ranked.confirmedOnly = ranked.all.filter((j) => j.fullyConfirmed);
  const seen = new Set<string>();
  ranked.alternatives = [];
  for (const j of ranked.all) {
    const key = j.legs.map((l) => l.trainNo).join("|");
    if (j === ranked.bestOverall || seen.has(key)) continue;
    seen.add(key);
    ranked.alternatives.push(j);
    if (ranked.alternatives.length === 4) break;
  }
  return ranked;
}
