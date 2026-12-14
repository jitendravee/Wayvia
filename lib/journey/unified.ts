import { createHash } from "node:crypto";
import { buildDoorPlan } from "../door-to-door/service";
import type { DoorPreferences } from "../door-to-door/types";
import type { AnnotatedJourney } from "../availability";
import { rankJourneys, seatPriority } from "../score";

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

/** Fill each availability group before spending local-routing budget on a lower group. */
export function shortlistDoorCandidates(
  journeys: AnnotatedJourney[],
  limit = 20,
) {
  const ordered = rankJourneys(journeys)?.all || [];
  const selected: AnnotatedJourney[] = [];
  for (let tier = 0; tier <= 4 && selected.length < limit; tier++) {
    const bucket = ordered.filter((j) => seatPriority(j) === tier);
    const groups = new Map<string, number>();
    for (const j of bucket) {
      const group = [
        j.legs[0].boardingStation || j.legs[0].from,
        j.legs.at(-1)!.deboardingStation || j.legs.at(-1)!.to,
        j.modesUsed.join(","),
      ].join("|");
      const count = groups.get(group) || 0;
      if (count >= 3) continue;
      groups.set(group, count + 1);
      selected.push(j);
      if (selected.length >= limit) break;
    }
    for (const j of bucket) {
      if (selected.length >= limit) break;
      if (!selected.includes(j)) selected.push(j);
    }
  }
  return selected;
}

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
  const selected = shortlistDoorCandidates(journeys);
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
      `Local connections evaluated for ${evaluated.size} shortlisted journeys. Other candidates need local checks.`,
      "Local travel prices are excluded where no verified fare source exists.",
    ],
  };
}
