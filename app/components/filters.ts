import type { AnnotatedJourney, Mode, RankedResults } from "../types";
import {
  journeySeatStatus,
  journeySignature,
  physicalChanges,
} from "@/lib/score";
export { journeySignature } from "@/lib/score";

export type SortKey = "best" | "cheapest" | "fastest" | "fewestChanges";
export type ConnectionFilter =
  "any" | "direct" | "oneChange" | "twoChanges" | "threeChanges";
export type DepartureWindow =
  "any" | "morning" | "afternoon" | "evening" | "night";
/** "mixed" = journeys that genuinely combine 2+ modes (e.g. train + bus), not just "any of train/bus/flight". */
export type TransportFilter = "any" | Mode | "mixed";

export interface FilterState {
  sort: SortKey;
  connections: ConnectionFilter;
  confirmedOnly: boolean;
  departure: DepartureWindow;
  /** Arrival-time window, same buckets as `departure` but checked against the last leg's arrival. */
  arrival: DepartureWindow;
  maxFare: number | null; // null = no cap
  /** Intercity duration, including waits, in minutes. null = no cap. */
  maxDuration: number | null;
  /** Also selects which providers the server searches. */
  transport: TransportFilter;
}

export const DEFAULT_FILTERS: FilterState = {
  sort: "best",
  connections: "any",
  confirmedOnly: false,
  departure: "any",
  arrival: "any",
  maxFare: null,
  maxDuration: null,
  transport: "any",
};

// Class/quota aren't part of FilterState on purpose: unlike the filters below,
// they change what the backend actually queries (fare + seat availability are
// class/quota-specific), so they live on the FiltersBar UI but are wired to
// trigger a fresh /api/search call rather than a client-side re-filter. See
// PageClient's refineByClassQuota.
export const TRAVEL_CLASS_OPTIONS: { value: string; label: string }[] = [
  { value: "1A", label: "1A · AC First" },
  { value: "2A", label: "2A · AC 2-Tier" },
  { value: "3A", label: "3A · AC 3-Tier" },
  { value: "SL", label: "SL · Sleeper" },
  { value: "3E", label: "3E · AC 3 Economy" },
  { value: "CC", label: "CC · AC Chair Car" },
  { value: "2S", label: "2S · Second Sitting" },
];

export const QUOTA_OPTIONS: { value: string; label: string }[] = [
  { value: "GN", label: "General" },
  { value: "TQ", label: "Tatkal" },
  { value: "LD", label: "Ladies" },
];

export const TRANSPORT_OPTIONS: { value: TransportFilter; label: string }[] = [
  { value: "any", label: "All modes" },
  { value: "train", label: "Train" },
  { value: "bus", label: "Bus" },
  { value: "mixed", label: "Train + bus" },
];

export function normalizeFilters(filters: FilterState): FilterState {
  const connections =
    filters.transport === "mixed" && filters.connections === "direct"
      ? "any"
      : (filters.transport === "bus" || filters.transport === "mixed") &&
          filters.connections === "threeChanges"
        ? "twoChanges"
        : filters.connections;
  return { ...filters, connections };
}

/** Clearing display preferences must never switch the selected transport. */
export function resetFilters(transport: TransportFilter): FilterState {
  return { ...DEFAULT_FILTERS, transport };
}

export function activeFilterCount(filters: FilterState) {
  return (Object.keys(DEFAULT_FILTERS) as (keyof FilterState)[]).filter(
    (key) =>
      key !== "sort" &&
      key !== "transport" &&
      filters[key] !== DEFAULT_FILTERS[key],
  ).length;
}
/** Which badge (if any) a journey card should show, relative to the rest of its result set. */
export function tagFor(
  journey: AnnotatedJourney,
  ranked: RankedResults,
): string | undefined {
  const sig = journeySignature(journey);

  if (ranked.cheapest && journeySignature(ranked.cheapest) === sig)
    return "Cheapest";
  if (ranked.fastest && journeySignature(ranked.fastest) === sig)
    return "Fastest";
  if (ranked.easiest && journeySignature(ranked.easiest) === sig)
    return "Fewest changes";
  if (
    ranked.mostReliable &&
    journeySignature(ranked.mostReliable) === sig &&
    journeySeatStatus(journey) === "available"
  ) {
    return "Most reliable";
  }
  if (journeySeatStatus(journey) === "available") return "Confirmed";
  return journey.connections === 0 ? "Direct backup" : "Backup route";
}
export const DEPARTURE_WINDOW_LABEL: Record<DepartureWindow, string> = {
  any: "Any time",
  morning: "Morning · 6am–12pm",
  afternoon: "Afternoon · 12pm–5pm",
  evening: "Evening · 5pm–9pm",
  night: "Night · 9pm–6am",
};

function departureHour(journey: AnnotatedJourney): number {
  return Math.floor((journey.legs[0].depAbsMin % 1440) / 60);
}

function arrivalHour(journey: AnnotatedJourney): number {
  const lastLeg = journey.legs[journey.legs.length - 1];
  return Math.floor((lastLeg.arrAbsMin % 1440) / 60);
}

function inWindow(hour: number, window: DepartureWindow): boolean {
  switch (window) {
    case "morning":
      return hour >= 6 && hour < 12;
    case "afternoon":
      return hour >= 12 && hour < 17;
    case "evening":
      return hour >= 17 && hour < 21;
    case "night":
      return hour >= 21 || hour < 6;
    default:
      return true;
  }
}

function matchesTransport(
  journey: AnnotatedJourney,
  transport: TransportFilter,
): boolean {
  if (transport === "any") return true;
  if (transport === "mixed") return journey.modesUsed.length > 1;
  return journey.modesUsed.length === 1 && journey.modesUsed[0] === transport;
}

export function applyFilters(
  journeys: AnnotatedJourney[],
  filters: FilterState,
): AnnotatedJourney[] {
  let out = journeys.filter((j) => {
    if (filters.connections === "direct" && physicalChanges(j) !== 0)
      return false;
    if (filters.connections === "oneChange" && physicalChanges(j) > 1)
      return false;
    if (filters.connections === "twoChanges" && physicalChanges(j) > 2)
      return false;
    if (filters.connections === "threeChanges" && physicalChanges(j) > 3)
      return false;
    if (
      filters.confirmedOnly &&
      (journeySeatStatus(j) !== "available" ||
        j.connectionSupport === "infeasible")
    )
      return false;
    if (
      filters.departure !== "any" &&
      !inWindow(departureHour(j), filters.departure)
    )
      return false;
    if (filters.arrival !== "any" && !inWindow(arrivalHour(j), filters.arrival))
      return false;
    if (
      filters.maxFare !== null &&
      (j.totalFare === null || j.totalFare > filters.maxFare)
    )
      return false;
    if (
      filters.maxDuration !== null &&
      j.totalDurationMin > filters.maxDuration
    )
      return false;
    if (!matchesTransport(j, filters.transport)) return false;
    return true;
  });

  switch (filters.sort) {
    case "cheapest":
      out = [...out].sort(
        (a, b) => (a.totalFare ?? Infinity) - (b.totalFare ?? Infinity),
      );
      break;
    case "fastest":
      out = [...out].sort((a, b) => a.totalDurationMin - b.totalDurationMin);
      break;
    case "fewestChanges":
      out = [...out].sort((a, b) => a.connections - b.connections);
      break;
    default:
      // "best" - keep the server's balanced-score ordering (already sorted going in)
      break;
  }

  return out;
}

export function maxFareInSet(journeys: AnnotatedJourney[]): number {
  const fares = journeys
    .map((j) => j.totalFare)
    .filter((f): f is number => f !== null);
  return fares.length > 0 ? Math.max(...fares) : 0;
}

export function maxDurationInSet(journeys: AnnotatedJourney[]): number {
  return journeys.length > 0
    ? Math.max(...journeys.map((j) => j.totalDurationMin))
    : 0;
}

export interface TaggedJourney {
  journey: AnnotatedJourney;
  tag: string;
}

/** Keep the server's global availability order and page boundary intact.
 * Highlights label their existing cards; they never insert out-of-page cards above available seats. */
export function buildLeadList(
  ranked: RankedResults,
  limit = Infinity,
): TaggedJourney[] {
  const seen = new Set<string>(),
    result: TaggedJourney[] = [];
  const bestSignature = journeySignature(ranked.bestOverall);
  for (const journey of ranked.all) {
    const sig = journeySignature(journey);
    if (seen.has(sig)) continue;
    seen.add(sig);
    result.push({
      journey,
      tag:
        bestSignature === sig
          ? "Best overall"
          : (tagFor(journey, ranked) ?? "Alternative"),
    });
    if (result.length >= limit) break;
  }
  return result;
}
