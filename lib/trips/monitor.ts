import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  database,
  putRecord,
  readRecord,
  type Stored,
} from "../platform/store";
import { fetchRunningStatus } from "../erail/runningStatus";
import { atMinute } from "../door-to-door/planner";
import type { ActiveTrip, TripObservation } from "./types";
import { serviceKey } from "./types";
import { liveTrainObservation } from "./live-provider";
import { randomUUID } from "node:crypto";

const shared = new Map<string, { at: number; value: TripObservation }>();
export async function pollTrip(record: Stored<ActiveTrip>) {
  const trip = record.value;
  if (
    trip.state === "completed" ||
    (trip.lastPolledAt && Date.now() - Date.parse(trip.lastPolledAt) < 55000)
  )
    return record;
  const leg = trip.revisions.at(-1)!.journey.legs[trip.currentLeg];
  if (!leg || leg.mode !== "train") return record;
  const dep = Date.parse(atMinute(trip.input.date, leg.depAbsMin));
  if (Math.abs(dep - Date.now()) > 36 * 3600000) return record;
  const key = serviceKey(leg),
    cacheKey = `${trip.input.date}:${key}:${trip.onboard ? "arrival" : "boarding"}`;
  let observation = shared.get(cacheKey)?.value;
  if (
    !observation ||
    Date.now() - (shared.get(cacheKey)?.at || 0) > 60000 ||
    (observation.observedAt &&
      Date.now() - Date.parse(observation.observedAt) > 5 * 60000)
  ) {
    const fetchedAt = new Date().toISOString();
    try {
      const live = await liveTrainObservation(
        leg,
        trip.input.date,
        !!trip.onboard,
      );
      if (live) {
        observation = {
          serviceId: key,
          provider: "configured operational feed",
          fetchedAt,
          observedAt: live.observedAt,
          status: "reported",
          platform: live.platform,
          cancelled: live.status === "cancelled",
          predictedArrival: live.predictedArrival,
          message:
            live.status === "cancelled"
              ? "Provider reports this service cancelled."
              : `Provider reports ${live.status}${live.platform ? ` at platform ${live.platform}` : ""}.`,
        };
      } else if (process.env.RAIL_STATUS_PROVIDER_URL) {
        observation = {
          serviceId: key,
          provider: "configured operational feed",
          fetchedAt,
          status: "unverified-date",
          message:
            "Operational update did not match the requested dated service or was stale; it was not applied.",
        };
      } else {
        const status = await fetchRunningStatus(leg.trainNo, trip.input.date);
        // The legacy website date parameter is not a verified service-instance contract.
        // Never apply an unrelated train run's platform or delay to this passenger's itinerary.
        observation = {
          serviceId: key,
          provider: "eRail website",
          fetchedAt,
          status: status.success ? "unverified-date" : "unavailable",
          message: status.success
            ? "Running-status page retrieved, but its service date cannot be verified. Check the provider before relying on a platform or delay."
            : "Running status unavailable. Your scheduled itinerary is unchanged.",
        };
      }
    } catch {
      observation = {
        serviceId: key,
        provider: "eRail website",
        fetchedAt,
        status: "unavailable",
        message:
          "Running-status provider unavailable. Your scheduled itinerary is unchanged.",
      };
    }
    shared.set(cacheKey, { at: Date.now(), value: observation });
    if (shared.size > 500) shared.delete(shared.keys().next().value!);
  }
  const latest = await readRecord<ActiveTrip>(record.id, record.owner, "trip");
  if (!latest || latest.version !== record.version) return latest || record;
  const next = trip.revisions.at(-1)!.journey.legs[trip.currentLeg + 1];
  const localIndex =
    trip.currentLeg - (trip.revisions.at(-1)!.startLegIndex || 0);
  const local = trip.revisions
    .at(-1)!
    .journey.doorPlan?.connections.find(
      (c) => c.kind === "transfer" && c.fromStopKey === `${localIndex}-to`,
    );
  const allowance =
    10 +
    (trip.input.door?.boardingBufferMin || 30) +
    (local?.routes[0]?.durationMin || 0);
  observation = {
    ...observation,
    connectionAtRisk:
      !!next &&
      !!observation.predictedArrival &&
      Date.parse(observation.predictedArrival) + allowance * 60000 >
        Date.parse(atMinute(trip.input.date, next.depAbsMin)),
  };
  const state = observation.cancelled
    ? "disrupted"
    : observation.connectionAtRisk
      ? "at_risk"
      : trip.state;
  const changed = state !== trip.state;
  const value: ActiveTrip = {
    ...trip,
    state,
    lastPolledAt: new Date().toISOString(),
    observations: [
      ...trip.observations.filter(
        (o) => o.serviceId !== key || o.provider === "passenger",
      ),
      observation,
    ].slice(-20),
    events: changed
      ? [
          ...trip.events,
          {
            id: randomUUID(),
            at: new Date().toISOString(),
            kind: "operational-update",
            message: observation.message,
          },
        ].slice(-100)
      : trip.events,
  };
  let updated = await putRecord(
    {
      ...record,
      version: record.version + 1,
      updatedAt: new Date().toISOString(),
      value,
    },
    record.version,
  );
  if (changed) {
    const { notifyTrip } = await import("./notifications");
    await notifyTrip(
      value,
      observation.cancelled
        ? "A service was cancelled. Review your remaining journey."
        : "A connection may be at risk. Review your remaining journey.",
    ).catch(() => {});
    if (!trip.onboard && (trip.position || trip.currentLeg > 0)) {
      try {
        const { updateTrip } = await import("./service");
        updated = await updateTrip(updated, {
          version: updated.version,
          action: "replan",
        });
      } catch {
        /* Keep the current itinerary and its alert if recovery has no valid candidate. */
      }
    }
  }
  return updated;
}
export async function pollActiveTrips() {
  const db = database();
  let trips: Stored<ActiveTrip>[] = [];
  if (db) {
    const r = await db.query(
      "SELECT id,owner FROM wayvaya_records WHERE kind='trip' AND (expires_at IS NULL OR expires_at>now()) AND value->>'state'<>'completed' ORDER BY updated_at DESC LIMIT 100",
    );
    trips = (
      await Promise.all(
        r.rows.map((r) => readRecord<ActiveTrip>(r.id, r.owner, "trip")),
      )
    ).filter((r): r is Stored<ActiveTrip> => r !== null);
  } else {
    const root =
      process.env.WAYVAYA_DATA_DIR || path.join(process.cwd(), "data/wayvaya");
    for (const name of await readdir(root).catch(() => [])) {
      if (!name.endsWith(".json")) continue;
      const r = JSON.parse(await readFile(path.join(root, name), "utf8"));
      if (
        r.kind === "trip" &&
        (!r.expiresAt || Date.parse(r.expiresAt) > Date.now())
      )
        trips.push(r);
    }
  }
  for (const trip of trips)
    try {
      await pollTrip(trip);
    } catch (error) {
      if (!(error instanceof Error && error.message === "CONFLICT"))
        console.error("Trip status poll failed");
    }
  console.log(`Checked ${trips.length} active trip records`);
}
