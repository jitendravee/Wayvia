import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { SearchJob } from "../platform/searches";
import {
  newRecord,
  putRecord,
  readRecord,
  type Stored,
} from "../platform/store";
import type { ActiveTrip, TripEvent, Revision } from "./types";
import { serviceKey } from "./types";
import { runJourneySearch } from "../searchJourney";
import { evaluateDoorCandidates } from "../journey/unified";
import { atMinute } from "../door-to-door/planner";
import { validPoint } from "../door-to-door/validation";
import { validRequest } from "../door-to-door/validation";
import { buildDoorPlan } from "../door-to-door/service";

const event = (kind: string, message: string): TripEvent => ({
  id: randomUUID(),
  kind,
  message,
  at: new Date().toISOString(),
});
export async function selectTrip(owner: string, body: unknown) {
  const { searchId, journeyId, overrides } = z
    .object({
      searchId: z.string().uuid(),
      journeyId: z.string().regex(/^[a-f0-9]{24}$/),
      overrides: z
        .record(
          z.string().regex(/^\d-(from|to)$/),
          z.object({
            label: z.string().min(1).max(300),
            lat: z.number().min(-90).max(90),
            lon: z.number().min(-180).max(180),
          }),
        )
        .default({}),
    })
    .parse(body);
  const search = await readRecord<SearchJob>(searchId, owner, "search");
  const results = search?.value.result?.results;
  let journey =
    results &&
    [
      ...results.all,
      results.bestOverall,
      results.fastest,
      results.easiest,
      ...(results.cheapest ? [results.cheapest] : []),
    ].find((j) => j.journeyId === journeyId);
  if (!search || !journey)
    throw new Error("Journey not found. Search again before selecting it.");
  if (
    journey.legs.some((l) => l.isGap || l.source === "mock") ||
    (journey.connectionSupport === "infeasible" &&
      !Object.keys(overrides).length)
  )
    throw new Error("Choose a journey with a feasible connection window.");
  if (Object.keys(overrides).length) {
    const request = {
      date: search.value.input.date,
      legs: journey.legs,
      preferences: search.value.input.door || { boardingBufferMin: 30 },
      overrides,
    };
    if (!validRequest(request))
      throw new Error("Invalid boarding-point refinement");
    const plan = await buildDoorPlan(request);
    if (plan.status === "infeasible")
      throw new Error("Refined local connections do not fit this journey.");
    journey = {
      ...journey,
      doorPlan: plan,
      connectionSupport: plan.status === "planned" ? "estimated" : "incomplete",
      legs: journey.legs.map((leg, i) => ({
        ...leg,
        boardingPoint: overrides[`${i}-from`] || leg.boardingPoint,
        alightingPoint: overrides[`${i}-to`] || leg.alightingPoint,
      })),
    };
  }
  const value: ActiveTrip = {
    input: search.value.input,
    state: "booking_pending",
    currentLeg: 0,
    revisions: [
      {
        id: randomUUID(),
        at: new Date().toISOString(),
        journey,
        reason: "Selected journey",
      },
    ],
    tickets: {},
    events: [
      event(
        "selected",
        "Journey saved. Provider links do not confirm bookings; confirm your tickets after booking.",
      ),
    ],
    observations: [],
  };
  return putRecord(newRecord("trip", owner, value, 30 * 86400000));
}
export const actionSchema = z.object({
  version: z.number().int().positive(),
  action: z.enum([
    "advance-local",
    "continue-split",
    "confirm-ticket",
    "start",
    "board",
    "alight",
    "complete",
    "missed",
    "report-delay",
    "position",
    "replan",
    "accept-replan",
    "dismiss-replan",
  ]),
  legIndex: z.number().int().min(0).max(12).optional(),
  delayMin: z.number().int().min(0).max(1440).optional(),
  proposalId: z.string().uuid().optional(),
  point: z.unknown().optional(),
});
export async function updateTrip(record: Stored<ActiveTrip>, body: unknown) {
  const action = actionSchema.parse(body);
  if (record.version !== action.version) throw new Error("CONFLICT");
  const trip = structuredClone(record.value),
    journey = trip.revisions.at(-1)!.journey;
  const index = action.legIndex ?? trip.currentLeg,
    leg = journey.legs[index];
  if (!leg && !["complete", "advance-local"].includes(action.action))
    throw new Error("Unknown journey stage");
  if (trip.state === "completed")
    throw new Error("This journey is already completed.");
  switch (action.action) {
    case "continue-split": {
      const next = journey.legs[trip.currentLeg + 1];
      if (
        !trip.onboard ||
        !next?.isSameTrainSplit ||
        next.trainNo !== leg.trainNo ||
        (leg.deboardingStation || leg.to) !==
          (next.boardingStation || next.from)
      )
        throw new Error("This is not a continuation on the same train.");
      if (!trip.tickets[serviceKey(next)])
        throw new Error(
          "Confirm the next ticket before continuing this split.",
        );
      trip.currentLeg++;
      trip.state = "on_leg";
      trip.events.push(
        event(
          "continued",
          "Passenger confirmed continuing on the same train with the next ticket.",
        ),
      );
      break;
    }
    case "advance-local": {
      if (trip.onboard)
        throw new Error(
          "Local progress cannot change while you are on an intercity service.",
        );
      const revision = trip.revisions.at(-1)!,
        localIndex = trip.currentLeg - (revision.startLegIndex || 0);
      const connection =
        trip.currentLeg >= journey.legs.length
          ? journey.doorPlan?.connections.find((c) => c.kind === "last-mile")
          : localIndex === 0
            ? journey.doorPlan?.connections.find((c) => c.kind === "first-mile")
            : journey.doorPlan?.connections.find(
                (c) =>
                  c.kind === "transfer" &&
                  c.fromStopKey === `${localIndex - 1}-to`,
              );
      const key = `${revision.id}:${connection?.id}`,
        steps = connection?.routes[0]?.steps || [],
        index = trip.localProgress?.[key] || 0;
      if (index >= steps.length)
        throw new Error("No remaining local step to confirm.");
      trip.localProgress = { ...trip.localProgress, [key]: index + 1 };
      trip.events.push(
        event(
          "local-progress",
          `Passenger confirmed completing a local ${steps[index].mode.toLowerCase()} step.`,
        ),
      );
      break;
    }

    case "confirm-ticket":
      trip.tickets[serviceKey(leg)] = {
        confirmedAt: new Date().toISOString(),
        verification: "passenger-reported",
      };
      if (
        !trip.onboard &&
        ["selected", "booking_pending", "ready"].includes(trip.state)
      )
        trip.state = journey.legs.every((l) => trip.tickets[serviceKey(l)])
          ? "ready"
          : "booking_pending";
      trip.events.push(
        event("ticket", "Ticket confirmation recorded as passenger-reported."),
      );
      break;
    case "start":
      if (!journey.legs.every((l) => trip.tickets[serviceKey(l)]))
        throw new Error("Confirm each ticket before starting guidance.");
      trip.state = "ready";
      trip.events.push(
        event(
          "started",
          "Trip guidance started. Follow the first access step.",
        ),
      );
      break;
    case "board":
      if (index !== trip.currentLeg)
        throw new Error("Confirm the current stage first.");
      if (!trip.tickets[serviceKey(leg)])
        throw new Error("Confirm your ticket for this service first.");
      trip.onboard = true;
      trip.state = "on_leg";
      trip.events.push(
        event("boarded", `Passenger confirmed boarding ${leg.trainName}.`),
      );
      break;
    case "alight":
      if (!trip.onboard || index !== trip.currentLeg)
        throw new Error("Confirm boarding this stage first.");
      trip.onboard = false;
      trip.currentLeg = index + 1;
      trip.state = "transferring";
      trip.events.push(
        event("alighted", `Passenger confirmed leaving ${leg.trainName}.`),
      );
      break;
    case "complete":
      if (trip.currentLeg < journey.legs.length)
        throw new Error("Confirm arrival for the remaining services first.");
      trip.state = "completed";
      break;
    case "missed":
      if (trip.onboard)
        throw new Error("You have already confirmed boarding this service.");
      if (index !== trip.currentLeg)
        throw new Error("Report changes for the current stage.");
      trip.state = "disrupted";
      trip.events.push(
        event(
          "missed",
          `Passenger reported missing ${leg.trainName}. Find alternatives for the remaining journey.`,
        ),
      );
      break;
    case "report-delay":
      if (index !== trip.currentLeg || action.delayMin === undefined)
        throw new Error("Provide a delay for the current stage.");
      trip.observations = [
        ...trip.observations.filter((o) => o.serviceId !== serviceKey(leg)),
        {
          serviceId: serviceKey(leg),
          provider: "passenger",
          fetchedAt: new Date().toISOString(),
          observedAt: new Date().toISOString(),
          status: "reported",
          delayMin: action.delayMin,
          message: "Delay reported by passenger; not independently verified.",
        },
      ];
      trip.state = "at_risk";
      trip.events.push(
        event("delay", `Passenger reported ${action.delayMin} minutes delay.`),
      );
      break;
    case "position":
      if (!validPoint(action.point))
        throw new Error("Choose an exact current location.");
      trip.position = action.point;
      trip.events.push(
        event("position", "Current location updated by passenger."),
      );
      break;
    case "replan":
      trip.proposal = await proposeRemaining(trip);
      trip.state = "needs_confirmation";
      trip.events.push(
        event(
          "proposal",
          "A revised remaining journey is ready for review. No tickets were purchased or cancelled.",
        ),
      );
      break;
    case "accept-replan":
      if (!trip.proposal || action.proposalId !== trip.proposal.id)
        throw new Error("This proposal has changed. Review it again.");
      trip.revisions.push(trip.proposal);
      delete trip.proposal;
      trip.state = trip.revisions
        .at(-1)!
        .journey.legs.slice(trip.currentLeg)
        .every((l) => trip.tickets[serviceKey(l)])
        ? "ready"
        : "booking_pending";
      trip.events.push(
        event(
          "accepted",
          "Revised journey accepted. Existing tickets remain recorded; book any new services separately.",
        ),
      );
      break;
    case "dismiss-replan":
      delete trip.proposal;
      trip.state = "at_risk";
      trip.events.push(
        event(
          "dismissed",
          "Alternative dismissed. Your current itinerary is unchanged.",
        ),
      );
      break;
  }
  trip.events = trip.events.slice(-100);
  if (action.action === "replan" && trip.notification) {
    const { notifyTrip } = await import("./notifications");
    await notifyTrip(
      trip,
      "A revised remaining journey is ready for your review.",
    ).catch(() => {});
  }
  return putRecord(
    {
      ...record,
      version: record.version + 1,
      value: trip,
      updatedAt: new Date().toISOString(),
    },
    record.version,
  );
}

async function proposeRemaining(trip: ActiveTrip): Promise<Revision> {
  const old = trip.revisions.at(-1)!.journey;
  if (trip.onboard)
    throw new Error(
      "Confirm where you have alighted before changing the remaining route.",
    );
  const current = old.legs[trip.currentLeg];
  if (!current) throw new Error("No remaining services to replan.");
  const now = new Date(),
    date = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10),
    time = new Date(now.getTime() + 330 * 60000).toISOString().slice(11, 16);
  const retainedIndex = old.legs.findIndex(
    (l, i) =>
      i > trip.currentLeg &&
      !!trip.tickets[serviceKey(l)] &&
      Date.parse(atMinute(trip.input.date, l.depAbsMin)) > now.getTime(),
  );
  const retained = retainedIndex >= 0 ? old.legs.slice(retainedIndex) : [];
  const to = retained.length
    ? retained[0].boardingStation || retained[0].from
    : trip.input.to;
  const input = {
    ...trip.input,
    from:
      trip.currentLeg > 0
        ? old.legs[trip.currentLeg - 1].deboardingStation ||
          old.legs[trip.currentLeg - 1].to
        : current.boardingStation || current.from,
    to,
    date,
    page: 1,
    pageSize: 20,
    door: {
      ...trip.input.door,
      boardingBufferMin: trip.input.door?.boardingBufferMin || 30,
      origin: trip.position,
      destination: retained.length ? undefined : trip.input.door?.destination,
      departureTime: time,
      includeLastMile: !retained.length,
    },
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      runJourneySearch(input),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "Alternative search timed out. Your existing itinerary is unchanged.",
              ),
            ),
          60000,
        );
      }),
    ]);
    const offset =
      (Date.parse(date + "T00:00:00+05:30") -
        Date.parse(trip.input.date + "T00:00:00+05:30")) /
      60000;
    const candidates =
      result.results?.all.filter(
        (j) => Date.parse(atMinute(date, j.legs[0].depAbsMin)) >= now.getTime(),
      ) || [];
    for (const j of candidates) {
      const changed = j.legs.map((l) => ({
        ...l,
        depAbsMin: l.depAbsMin + offset,
        arrAbsMin: l.arrAbsMin + offset,
      }));
      const suffix = [...changed, ...retained];
      if (
        suffix.some((l, i) => i > 0 && l.depAbsMin <= suffix[i - 1].arrAbsMin)
      )
        continue;
      const fare = suffix.every((l) => l.fare !== null)
        ? suffix.reduce((s, l) => s + (l.fare || 0), 0)
        : null;
      const candidate = {
        ...j,
        legs: suffix,
        connections: suffix.length - 1,
        totalFare: fare,
        totalDurationMin: suffix.at(-1)!.arrAbsMin - suffix[0].depAbsMin,
      };
      const checked = await evaluateDoorCandidates(
        [candidate],
        trip.input.date,
        {
          ...input.door,
          departureTime: undefined,
          includeLastMile: true,
          destination: trip.input.door?.destination,
        },
      );
      const route = checked.journeys[0];
      if (route.connectionSupport === "infeasible") continue;
      const completed = old.legs.slice(0, trip.currentLeg);
      return {
        id: randomUUID(),
        at: new Date().toISOString(),
        journey: { ...route, legs: [...completed, ...route.legs] },
        startLegIndex: completed.length,
        reason: retained.length
          ? "Replanned access to your next booked service; its remaining booked itinerary is preserved. Unverified local sections still require confirmation."
          : "Replanned from your confirmed current stage. Review local coverage and purchase any replacement tickets.",
      };
    }
    throw new Error(
      retained.length
        ? "No feasible alternative preserving the next booked service was found. Your itinerary is unchanged."
        : "No supported alternative was found for the remaining journey.",
    );
  } finally {
    clearTimeout(timer);
  }
}
