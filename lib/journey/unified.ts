import { createHash } from "node:crypto";
import { buildDoorPlan } from "../door-to-door/service";
import type { DoorPreferences } from "../door-to-door/types";
import type { AnnotatedJourney } from "../availability";

export const journeyIdentity = (j: Pick<AnnotatedJourney, "legs">) =>
  createHash("sha256")
    .update(
      JSON.stringify(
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
      ),
    )
    .digest("hex")
    .slice(0, 24);

export async function evaluateDoorCandidates(
  journeys: AnnotatedJourney[],
  date: string,
  preferences: DoorPreferences,
  onProgress?: (event: { step: number; detail: string }) => void,
) {
  onProgress?.({
    step: 4,
    detail: "Checking local access, station changes and final connections…",
  });
  const ordered = [...journeys].sort(
    (a, b) =>
      a.connections - b.connections || a.totalDurationMin - b.totalDurationMin,
  );
  const selected: AnnotatedJourney[] = [];
  const groups = new Map<string, number>();
  // Diversify the shortlist by physical endpoints and service modes before evaluating local travel.
  for (const j of ordered) {
    const group = [
      j.legs[0].boardingStation || j.legs[0].from,
      j.legs.at(-1)!.deboardingStation || j.legs.at(-1)!.to,
      j.modesUsed.join(","),
    ].join("|");
    const n = groups.get(group) || 0;
    if (n >= 3) continue;
    groups.set(group, n + 1);
    selected.push(j);
    if (selected.length === 20) break;
  }
  for (const j of ordered) {
    if (selected.length >= 20) break;
    if (!selected.includes(j)) selected.push(j);
  }
  const evaluated = new Map<string, AnnotatedJourney>();
  let cursor = 0;
  const started = Date.now();
  await Promise.all(
    Array.from({ length: Math.min(3, selected.length) }, async () => {
      while (cursor < selected.length && Date.now() - started < 18000) {
        const j = selected[cursor++],
          id = journeyIdentity(j);
        try {
          const plan = await buildDoorPlan({ date, legs: j.legs, preferences });
          const first = plan.connections.find((c) => c.kind === "first-mile")
              ?.routes[0],
            last = plan.connections.find((c) => c.kind === "last-mile")
              ?.routes[0];
          const departure = first?.departure,
            arrival = last?.arrival;
          const approximate = plan.connections.some(
            (c) =>
              c.status === "same-station" ||
              c.routes.some((r) => r.quality !== "street-verified"),
          );
          const support =
            plan.status === "infeasible"
              ? "infeasible"
              : plan.status !== "planned"
                ? "incomplete"
                : approximate
                  ? "estimated"
                  : "supported";
          const doorDurationMin =
            departure && arrival
              ? Math.ceil((Date.parse(arrival) - Date.parse(departure)) / 60000)
              : undefined;
          evaluated.set(id, {
            ...j,
            journeyId: id,
            doorPlan: plan,
            doorDeparture: departure,
            doorArrival: arrival,
            doorDurationMin,
            connectionSupport: support,
          });
        } catch {
          evaluated.set(id, {
            ...j,
            journeyId: id,
            connectionSupport: "incomplete",
          });
        }
      }
    }),
  );
  return {
    journeys: journeys.map(
      (j) =>
        evaluated.get(journeyIdentity(j)) || {
          ...j,
          journeyId: journeyIdentity(j),
          connectionSupport: "incomplete" as const,
        },
    ),
    evaluated: evaluated.size,
    warnings: [
      `Local connections evaluated for ${selected.length} shortlisted journeys. Other candidates need local checks.`,
      "Local travel prices are excluded where no verified fare source exists.",
    ],
  };
}
