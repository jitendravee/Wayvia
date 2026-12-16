import type { Leg } from "../../graph/types";
import type { AvlAvailability, AvlStatusCategory } from "../../erail/avl";
import type { IxigoV3Service } from "./types";
import { minutesToHHMM } from "../types";
import { ixigoAutocomplete } from "./client";

/** Midnight of `date` ('YYYY-MM-DD'), as an epoch ms, in IST. India has no DST so a fixed +05:30 offset is always correct. */
function istMidnightEpochMs(date: string): number {
  return Date.parse(`${date}T00:00:00+05:30`);
}

/** Cache for ixigo city IDs to avoid repeated lookups for booking URLs */
export const ixigoCityIds: Map<string, number> = new Map();

/**
 * Populates the ixigo city ID cache with results from an autocomplete query.
 * This should be called whenever we get search results to keep the cache warm.
 */
export async function populateIxigoCityCache(query: string): Promise<void> {
  try {
    const results = await ixigoAutocomplete(query);
    for (const result of results) {
      // Only cache actual city records (not sub-entities like airports)
      if (result.alias_type === "City" && result.stn_rfn === 1) {
        ixigoCityIds.set(result.label.toLowerCase(), result.id);
        // Also cache common variations
        ixigoCityIds.set(result.label.toLowerCase().trim(), result.id);
      }
    }
  } catch (err) {
    console.error("Failed to populate ixigo city cache:", err);
  }
}

/**
 * Sets the ixigo city ID in the cache for a given city label.
 * @param cityLabel The city label (as resolved from station name)
 * @param cityId The ixigo city ID
 */
export function setIxigoCityId(cityLabel: string, cityId: number): void {
  const lower = cityLabel.toLowerCase();
  ixigoCityIds.set(lower, cityId);
  ixigoCityIds.set(lower.trim(), cityId);
}

/**
 * Maps one ixigo `serviceDetailsList` entry to our Leg shape, anchored to
 * the search date's midnight the exact same way train legs are (see
 * lib/graph/discover.ts's withAbsoluteTimes) — so a bus leg's depAbsMin/
 * arrAbsMin compare directly against a train leg's when building mixed
 * train+bus candidates, no separate unit-conversion needed downstream.
 *
 * Returns null (rather than throwing) for a malformed entry — one bad
 * record from ixigo shouldn't drop every other bus on the list.
 */
export function mapIxigoServiceToLeg(
  item: IxigoV3Service,
  from: string,
  to: string,
  searchDate: string,
  observedAt = new Date().toISOString(),
): Leg | null {
  const midnightMs = istMidnightEpochMs(searchDate);
  const timing = item.timings;
  if (
    !timing ||
    !item.serviceKey ||
    !timing.startTimeDateFormat?.endsWith("+05:30")
  )
    return null;
  const depMs = Date.parse(timing.startTimeDateFormat);
  if (!Number.isFinite(depMs)) return null;
  const duration = timing.travelTime?.match(/^(\d{1,3}):(\d{2}):(\d{2})$/);
  if (!duration || Number(duration[2]) >= 60 || Number(duration[3]) >= 60)
    return null;
  const durationMs =
    (Number(duration[1]) * 3600 +
      Number(duration[2]) * 60 +
      Number(duration[3])) *
    1000;
  if (durationMs <= 0 || durationMs > 72 * 3600_000) return null;
  // v3's arriveTimestamp is a naive arrival clock encoded as UTC (330
  // minutes late in the captured response). Use duration only when its
  // resulting IST arrival agrees with the provider's displayed clock.
  const arrMs = depMs + durationMs;
  const arrivalClock = new Date(arrMs + 330 * 60000)
    .toISOString()
    .slice(11, 16);
  if (arrivalClock !== timing.arriveTimeTwfFormat) return null;

  const depAbsMin = Math.round((depMs - midnightMs) / 60000);
  const arrAbsMin = Math.round((arrMs - midnightMs) / 60000);
  if (depAbsMin < 0 || depAbsMin >= 1440) return null;
  const durationMin = Math.max(1, arrAbsMin - depAbsMin);

  const seats = item.seatStats?.availableSeats;
  const seatsLeft =
    typeof seats === "number" && Number.isInteger(seats) && seats >= 0
      ? seats
      : null;
  const category: AvlStatusCategory =
    seatsLeft === null
      ? "UNKNOWN"
      : seatsLeft === 0
        ? "NOT_AVAILABLE"
        : "AVAILABLE";
  const availability: AvlAvailability = {
    key: `ixigo-bus-${item.serviceKey}`,
    category,
    count: seatsLeft,
    rawStatus:
      category === "AVAILABLE"
        ? `AVAILABLE ${seatsLeft}`
        : category === "UNKNOWN"
          ? "Seats not reported"
          : "SOLD OUT",
    rawNums: "",
    observedAt,
  };

  const fareNum = Number(item.fares?.fare);
  const fare = Number.isFinite(fareNum) && fareNum > 0 ? fareNum : null;

  const operator = item.travelerAgentName || item.serviceName || "Bus operator";
  const busType = item.busTypeName ? ` · ${item.busTypeName}` : "";
  return {
    mode: "bus",
    source: "live",
    trainNo: String(
      item.serviceKey ?? item.serviceId ?? `${from}-${to}-${depAbsMin}`,
    ),
    trainName: `${operator}${busType}`,
    from,
    to,
    departure: minutesToHHMM(depAbsMin).replace(".", ":"),
    arrival: minutesToHHMM(arrAbsMin).replace(".", ":"),
    travelTime: `${String(Math.floor(durationMin / 60)).padStart(2, "0")}:${String(durationMin % 60).padStart(2, "0")}`,
    runningDays: "1111111",
    depAbsMin,
    arrAbsMin,

    bookingUrl: buildIxigoBusBookingUrl(from, to, searchDate),

    precomputed: { availability, fare },
  };
}

function buildIxigoBusBookingUrl(from: string, to: string, date: string) {
  const fromId =
    ixigoCityIds.get(from.toLowerCase()) ||
    ixigoCityIds.get(from.toLowerCase().trim());
  const toId =
    ixigoCityIds.get(to.toLowerCase()) ||
    ixigoCityIds.get(to.toLowerCase().trim());

  if (!fromId || !toId) {
    return null; // or construct a generic search URL if preferred
  }

  return `https://www.ixigo.com/buses/bus_search/${encodeURIComponent(from)}/${fromId}/${encodeURIComponent(to)}/${toId}/${date}/O`;
}
