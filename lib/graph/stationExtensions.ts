import { getRoute } from "../erail/client";
import type { BetweenStationEntry, RouteStop } from "../erail/prettify";
import type { Leg, JourneyCandidate } from "./types";
import { DEFAULT_HUBS } from "./hubs";
import { shiftOperatingDays } from "../journey/service-date";

/** Cache train route stops by train number to avoid repeat lookups during search. */
const routeStopCache = new Map<string, Promise<RouteStop[] | null>>();

function fetchTrainRouteStops(trainNo: string): Promise<RouteStop[] | null> {
  let pending = routeStopCache.get(trainNo);
  if (pending) return pending;

  pending = (async () => {
    try {
      const res = await getRoute(trainNo);
      if (!res || !res.success || !Array.isArray(res.data)) return null;
      return res.data as RouteStop[];
    } catch {
      return null;
    }
  })();

  routeStopCache.set(trainNo, pending);
  return pending;
}

function toMinutes(time: string): number {
  const norm = time.replace(".", ":");
  const [h, m] = norm.split(":").map(Number);
  return h * 60 + (m || 0);
}

function withAbsoluteTimes(
  leg: Omit<Leg, "depAbsMin" | "arrAbsMin">,
  dayOffset: number,
): Leg {
  const depMin = toMinutes(leg.departure);
  const travelMin = toMinutes(leg.travelTime);
  const depAbsMin = dayOffset * 1440 + depMin;
  const arrAbsMin = depAbsMin + travelMin;
  return { ...leg, depAbsMin, arrAbsMin };
}

const MAJOR_JUNCTION_CODES = new Set(
  DEFAULT_HUBS.map((h) => h.code.toUpperCase()),
);

/**
 * Discovers same-train splits, origin extensions, and destination extensions
 * for direct trains running between `fromCode` and `toCode`.
 */
export async function discoverStationExtensions(
  directEntries: BetweenStationEntry[],
): Promise<JourneyCandidate[]> {
  const candidates: JourneyCandidate[] = [];

  // Limit processing to top 8 direct trains to keep latency bounded
  const sampleEntries = directEntries.slice(0, 8);

  // 1. Origin Extensions & Destination Extensions
  for (const entry of sampleEntries) {
    const t = entry.train_base;
    const sourceCode = (t.source_stn_code || "").toUpperCase();
    const destCode = (t.dstn_stn_code || "").toUpperCase();
    const actualFrom = t.from_stn_code.toUpperCase(),
      actualTo = t.to_stn_code.toUpperCase();

    // Origin Extension (Boarding Point Shift):
    // If the train originates earlier than `fromCode`, booking from `sourceCode`
    // with boarding point set to `fromCode` often accesses the massive General Quota pool.
    if (sourceCode && sourceCode !== actualFrom) {
      const originLeg: Omit<Leg, "depAbsMin" | "arrAbsMin"> = {
        mode: "train",
        source: "live",
        trainNo: t.train_no,
        trainName: t.train_name,
        from: sourceCode,
        to: actualTo,
        departure: t.from_time,
        arrival: t.to_time,
        travelTime: t.travel_time,
        runningDays: t.running_days,
        bookingUrl: "https://www.irctc.co.in/nget/train-search",
        boardingStation: actualFrom,
      };

      candidates.push({
        legs: [withAbsoluteTimes(originLeg, 0)],
        extensionType: "origin_extension",
      });
    }

    // Destination Extension (Beyond Station Shift):
    // If the train terminates farther than `toCode`, booking to `destCode`
    // and alighting at `toCode` can bypass waitlisted intermediate quotas.
    if (destCode && destCode !== actualTo) {
      const destLeg: Omit<Leg, "depAbsMin" | "arrAbsMin"> = {
        mode: "train",
        source: "live",
        trainNo: t.train_no,
        trainName: t.train_name,
        from: actualFrom,
        to: destCode,
        departure: t.from_time,
        arrival: t.to_time,
        travelTime: t.travel_time,
        runningDays: t.running_days,
        bookingUrl: "https://www.irctc.co.in/nget/train-search",
        deboardingStation: actualTo,
      };

      candidates.push({
        legs: [withAbsoluteTimes(destLeg, 0)],
        extensionType: "dest_extension",
      });
    }
  }

  // 2. Same-Train Splits (Dual PNR on the EXACT same train)
  // For trains with travel times > 4 hours, fetch intermediate stops and find candidate split stations
  const splitPromises = sampleEntries.slice(0, 5).map(async (entry) => {
    const t = entry.train_base;
    const stops = await fetchTrainRouteStops(t.train_no);
    if (!stops || stops.length < 4) return [];

    const fromIdx = stops.findIndex(
      (s) => s.source_stn_code.toUpperCase() === t.from_stn_code.toUpperCase(),
    );
    const toIdx = stops.findIndex(
      (s) => s.source_stn_code.toUpperCase() === t.to_stn_code.toUpperCase(),
    );

    // Ensure `from` occurs before `to` along the route
    if (fromIdx === -1 || toIdx === -1 || fromIdx >= toIdx) return [];

    // Potential split points between fromIdx and toIdx
    const intermediateStops = stops.slice(fromIdx + 1, toIdx);
    if (intermediateStops.length === 0) return [];

    // Prioritize major junctions or midpoint stations
    const scoredSplits = intermediateStops.map((stop, idx) => {
      const code = stop.source_stn_code.toUpperCase();
      const isJunction = MAJOR_JUNCTION_CODES.has(code);
      // Prefer stations near the middle of the leg sequence
      const midpointDist = Math.abs(idx - intermediateStops.length / 2);
      const score = (isJunction ? 10 : 0) - midpointDist;
      return { stop, score };
    });

    scoredSplits.sort((a, b) => b.score - a.score);
    const bestSplits = scoredSplits.slice(0, 2);

    const splitCandidates: JourneyCandidate[] = [];

    for (const { stop } of bestSplits) {
      const splitCode = stop.source_stn_code.toUpperCase();

      const startDay = Number(stops[fromIdx].day),
        splitDay = Number(stop.day),
        endDay = Number(stops[toIdx].day);
      if (
        !Number.isFinite(startDay) ||
        !Number.isFinite(splitDay) ||
        !Number.isFinite(endDay) ||
        startDay < 1 ||
        splitDay < startDay ||
        endDay < splitDay
      )
        continue;
      const leg1DepMin = toMinutes(t.from_time);
      const splitArrMin =
        (splitDay - startDay) * 1440 + toMinutes(stop.arrive || stop.depart);
      const leg1TravelMin = splitArrMin - leg1DepMin;

      const leg2DepMin =
        (splitDay - startDay) * 1440 + toMinutes(stop.depart || stop.arrive);
      const leg2ArrMin = (endDay - startDay) * 1440 + toMinutes(t.to_time);
      const leg2TravelMin = leg2ArrMin - leg2DepMin;
      if (leg1TravelMin <= 0 || leg2TravelMin <= 0 || leg2DepMin < splitArrMin)
        continue;

      const formatHHMM = (min: number) => {
        const h = Math.floor(min / 60);
        const m = min % 60;
        return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      };

      const leg1: Leg = {
        mode: "train",
        source: "live",
        trainNo: t.train_no,
        trainName: t.train_name,
        from: t.from_stn_code.toUpperCase(),
        to: splitCode,
        departure: t.from_time,
        arrival: stop.arrive || stop.depart,
        travelTime: formatHHMM(leg1TravelMin),
        runningDays: t.running_days,
        depAbsMin: leg1DepMin,
        arrAbsMin: leg1DepMin + leg1TravelMin,
        bookingUrl: "https://www.irctc.co.in/nget/train-search",
        isSameTrainSplit: true,
      };

      const leg2: Leg = {
        mode: "train",
        source: "live",
        trainNo: t.train_no,
        trainName: t.train_name,
        from: splitCode,
        to: t.to_stn_code.toUpperCase(),
        departure: stop.depart || stop.arrive,
        arrival: t.to_time,
        travelTime: formatHHMM(leg2TravelMin),
        runningDays: shiftOperatingDays(
          t.running_days,
          Math.floor(leg2DepMin / 1440),
        ),
        depAbsMin: leg2DepMin,
        arrAbsMin: leg2ArrMin,
        bookingUrl: "https://www.irctc.co.in/nget/train-search",
        isSameTrainSplit: true,
      };

      splitCandidates.push({
        legs: [leg1, leg2],
        hub: splitCode,
        hubSource: "route-topology",
        extensionType: "same_train_split",
      });
    }

    return splitCandidates;
  });

  const splitResults = await Promise.all(splitPromises);
  for (const list of splitResults) {
    for (const item of list) {
      candidates.push(item);
    }
  }

  return candidates;
}
