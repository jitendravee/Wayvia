import { searchJourneyPlaceFirst } from "@/lib/journey/searchService";
import {
  annotateWithAvailability,
  annotatePartialCoverage,
} from "@/lib/availability";
import { rankJourneys, buildNarrative, summarizeSeats } from "@/lib/score";
import { buildMapOverview } from "@/lib/mapOverview";
import { leadingAvailableJourneys } from "./journey/comparison";
import type { Mode } from "@/lib/graph/types";
import type { SearchResponse } from "@/app/types";
import type {
  SortKey,
  ConnectionFilter,
  DepartureWindow,
  TransportFilter,
} from "@/app/components/filters";
import { applyFilters } from "@/app/components/filters";
import { getOrCreatePlace } from "@/lib/places/repository";
import { createSearchCache, type CandidateGenerationResult } from "@/lib/cache";
import { evaluateDoorCandidates } from "@/lib/journey/unified";
import type { DoorPreferences } from "@/lib/door-to-door/types";
import { rankDoorJourneys } from "./journey/door-ranking";
import { isFutureDeparture } from "./journey/service-date";
import { providerFailures } from "./transport/observations";
import { busSearchEnabled } from "./providers/ixigo/config";

/**
 * Local memory cache for candidate generation results.
 * Using a singleton instance for simplicity.
 * In the future, this could be replaced with a Redis-backed cache
 * without changing the rest of the search logic.
 */
const searchCache = createSearchCache({
  defaultTtlSeconds: 20 * 60, // 20 minutes
  maxEntries: 500,
});

/**
 * Map to deduplicate concurrent cache misses.
 * Keys are the same as cache keys, values are promises that resolve
 * to the candidate generation result.
 */
const inflightPromises = new Map<string, Promise<CandidateGenerationResult>>();

export interface JourneySearchParams {
  door?: DoorPreferences;
  onProgress?: (progress: { step: number; detail: string }) => void;
  from: string;
  to: string;
  date: string; // 'YYYY-MM-DD'
  travelClass: string;
  quota: string;
  maxHubs: number;
  maxConnections: 1 | 2 | 3;
  page: number;
  pageSize: number;
  /** Which modes to search — defaults to every mode with a registered provider (train + whatever's in lib/providers/registry.ts). */
  modes?: Mode[];
  /** Filters to apply to results before pagination */
  sort?: SortKey;
  connections?: ConnectionFilter;
  confirmedOnly?: boolean;
  departure?: DepartureWindow;
  arrival?: DepartureWindow;
  maxFare?: number | null;
  maxDuration?: number | null;
  transport?: TransportFilter;
}

/**
 * Runs one point-to-point journey search end to end: multimodal structural
 * discovery (train's own hub graph, plus direct + hub-crossing bus/flight —
 * mode-agnostic in the sense that it doesn't care about class/quota),
 * availability + fare annotation (train hits erail live; other modes use
 * their own precomputed data), ranking, and pagination. This is the entire
 * body of a single /api/search call — pulled out so a multi-city itinerary
 * (A→B on date1, B→C on date2, ...) can reuse it leg by leg instead of the
 * multi-city route reimplementing any of it.
 *
 * NOW WITH CACHING: The expensive candidate generation phase (graph search,
 * train multi-hop, provider discovery) is cached based on the parameters
 * that affect the generated candidate universe (from, to, date, maxHubs,
 * maxConnections, modes). Post-generation filters (sort, budget, etc.) are
 * applied after retrieving the cached candidate set.
 */
export async function runJourneySearch(
  params: JourneySearchParams,
): Promise<SearchResponse> {
  params.onProgress?.({
    step: 1,
    detail: "Discovering direct services and connecting routes…",
  });
  const { from, to, date, maxHubs, maxConnections, modes } = params;
  // Bus candidate legs contain dated live seat/fare observations. Do not
  // replay a 20-minute candidate snapshot as freshly checked bus seats.
  if ((modes ?? ["train", "bus"]).includes("bus") && busSearchEnabled()) {
    return buildSearchResponseFromCandidateResult(
      await runJourneySearchUncached(params),
      params,
    );
  }

  // --- 1. Resolve place queries to get stable place IDs for caching ---
  // We need to resolve the place queries to get stable IDs.
  const [originPlace, destinationPlace] = await Promise.all([
    getOrCreatePlace(from),
    getOrCreatePlace(to),
  ]);

  // If either place cannot be resolved, we cannot generate a cache key.
  // In that case, we skip caching and run the search directly.
  if (!originPlace || !destinationPlace) {
    const candidateResult = await runJourneySearchUncached(params);
    return buildSearchResponseFromCandidateResult(candidateResult, params);
  }

  // --- 2. Build cache key from generation-affecting parameters ---
  // Generation-affecting parameters: fromPlaceId, toPlaceId, date, maxHubs, maxConnections, modes (sorted)
  const modeList = (modes ?? []).slice().sort(); // create a sorted copy
  const cacheKey = JSON.stringify({
    from: originPlace.id,
    to: destinationPlace.id,
    date,
    maxHubs,
    maxConnections,
    modes: modeList,
    origin: params.door?.origin
      ? { lat: params.door.origin.lat, lon: params.door.origin.lon }
      : undefined,
    destination: params.door?.destination
      ? { lat: params.door.destination.lat, lon: params.door.destination.lon }
      : undefined,
  });

  // --- 3. Try to get cached candidate generation result ---
  let candidateResult: CandidateGenerationResult | null = null;

  // Check for in-flight promise first (to deduplicate concurrent requests)
  const inFlight = inflightPromises.get(cacheKey);
  if (inFlight) {
    try {
      candidateResult = await inFlight;
    } catch {
      // If the in-flight promise failed, remove it and fall back to uncached
      inflightPromises.delete(cacheKey);
      // fall through to uncached
    }
  }

  if (!candidateResult) {
    // Check the cache
    const cached = await searchCache.get(cacheKey);
    if (cached !== null) {
      candidateResult = cached;
    }
  }

  // --- 4. If cache miss, run the expensive discovery and cache the result ---
  if (candidateResult === null) {
    // Create a promise for the uncached search to deduplicate concurrent misses
    const uncachedPromise = runJourneySearchUncached(params).then(
      async (result) => {
        // Cache the result
        if (!providerFailures()) await searchCache.set(cacheKey, result);
        // Remove from in-flight map
        inflightPromises.delete(cacheKey);
        return result;
      },
    );

    // Store the promise in the in-flight map to deduplicate
    inflightPromises.set(cacheKey, uncachedPromise);
    try {
      candidateResult = await uncachedPromise;
    } catch (err) {
      // If the uncached search fails, remove the in-flight promise and throw
      inflightPromises.delete(cacheKey);
      throw err;
    }
  }

  // --- 5. Build the full SearchResponse from the candidate generation result ---
  return buildSearchResponseFromCandidateResult(candidateResult, params);
}

/**
 * Helper function to run the search without caching.
 * Used when we cannot generate a cache key (e.g., place resolution fails)
 * or as the underlying implementation for cache misses.
 */
async function runJourneySearchUncached(
  params: JourneySearchParams,
): Promise<CandidateGenerationResult> {
  const { from, to, date, maxHubs, maxConnections, modes } = params;
  // searchJourneyPlaceFirst returns the exact shape of CandidateGenerationResult
  return await searchJourneyPlaceFirst(from, to, {
    date,
    maxHubs,
    maxConnections,
    modes,
    door: params.door,
  });
}

/**
 * Builds a full SearchResponse from a CandidateGenerationResult by applying
 * availability annotation, filtering, ranking, and pagination.
 */
async function buildSearchResponseFromCandidateResult(
  candidateResult: CandidateGenerationResult,
  params: JourneySearchParams,
): Promise<SearchResponse> {
  const {
    from,
    to,
    date,
    travelClass,
    quota,
    maxConnections,
    page,
    pageSize,
    modes,
    sort,
    connections,
    confirmedOnly,
    departure,
    arrival,
    maxFare,
    maxDuration,
    transport,
  } = params;
  const {
    direct,
    viaHub,
    viaTwoHub,
    viaThreeHub,
    partial,
    graph,
    suggestion,
    modesAvailable,
    candidatesByMode,
  } = candidateResult;
  const allCandidates = [
    ...direct,
    ...viaHub,
    ...viaTwoHub,
    ...viaThreeHub,
  ].filter(
    (c) => c.legs.length && isFutureDeparture(date, c.legs[0].depAbsMin),
  );

  // If no candidates, handle the no-results case
  if (allCandidates.length === 0) {
    // Determine the primary mode for the response when no candidates are found
    let primaryMode: Mode = "train"; // default fallback
    if (modes && modes.length > 0) {
      // Use the first requested mode if modes were specified
      primaryMode = modes[0];
    } else if (modesAvailable.length === 1) {
      // Single mode available - use that mode
      primaryMode = modesAvailable[0];
    } else if (modesAvailable.length > 1) {
      // Multiple modes available - use the mode with the most candidates
      let maxCount = 0;
      for (const mode of modesAvailable) {
        const count = candidatesByMode[mode] ?? 0;
        if (count > maxCount) {
          maxCount = count;
          primaryMode = mode;
        }
      }
    }

    return {
      from,
      to,
      date,
      travelClass,
      quota,
      mode: primaryMode,
      modesAvailable,
      candidatesByMode,
      graph,
      maxConnections,
      candidates: {
        direct: 0,
        oneConnection: 0,
        twoConnection: 0,
        threeConnection: 0,
      },
      narrative: buildNarrative(null, 0, 0, 0, 0, partial.length, 0, 0),
      suggestion,
      results: null,
      fullyConfirmedCount: 0,
      seatSummary: summarizeSeats([]),
      mapOverview: [],
      partial: [], // Empty partial coverage when no candidates
    };
  }

  // Annotate with availability (this step is not cached because it depends on travelClass, quota, date)
  params.onProgress?.({
    step: 2,
    detail: `Checking seat availability across ${allCandidates.length} candidate journeys…`,
  });
  const [annotated, annotatedPartial] = await Promise.all([
    annotateWithAvailability(allCandidates, date, travelClass, quota, {
      onFares: (count) =>
        params.onProgress?.({
          step: 3,
          detail: `Availability received. Checking fares for ${count} available legs, with a 6-second fare lookup limit…`,
        }),
    }),
    annotatePartialCoverage(partial, date, travelClass, quota),
  ]);

  let allAnnotated = [...annotated];

  // Estimated gaps and mock services cannot become validated connections.
  allAnnotated = allAnnotated.filter(
    (j) => !j.legs.some((l) => l.isGap || l.source === "mock"),
  );

  // Apply filters FIRST, then rank
  params.onProgress?.({
    step: 4,
    detail: "Ranking routes and preparing your results…",
  });
  const frontendFilters = {
    sort: sort ?? "best",
    connections: connections ?? "any",
    confirmedOnly: confirmedOnly ?? false,
    departure: departure ?? "any",
    arrival: arrival ?? "any",
    maxFare: maxFare ?? null,
    maxDuration: maxDuration ?? null,
    transport: transport ?? "any",
  };
  const eligibleJourneys = applyFilters(allAnnotated, frontendFilters);
  const doorEvaluation = params.door
    ? await evaluateDoorCandidates(
        eligibleJourneys,
        params.date,
        params.door,
        params.onProgress,
      )
    : null;
  const filteredJourneys = applyFilters(
    doorEvaluation?.journeys ?? eligibleJourneys,
    frontendFilters,
  );
  const ranked = doorEvaluation
    ? rankDoorJourneys(filteredJourneys, sort)
    : rankJourneys(filteredJourneys, sort);

  // Compute counts from filtered results for the narrative
  const directCount = filteredJourneys.filter(
    (j) => j.connections === 0,
  ).length;
  const viaHubCount = filteredJourneys.filter(
    (j) => j.connections === 1,
  ).length;
  const structuralCount = allAnnotated.length; // Structurally feasible before availability check
  const availableCount = filteredJourneys.length; // After filtering and ranking
  const partialCount = annotatedPartial.length;
  const viaTwoHubCount = filteredJourneys.filter(
    (j) => j.connections === 2,
  ).length;
  const viaThreeHubCount = filteredJourneys.filter(
    (j) => j.connections === 3,
  ).length;

  // Compute filtered modesAvailable and candidatesByMode for the response
  const filteredModeCounts: Record<Mode, number> = {
    train: 0,
    bus: 0,
    flight: 0,
  };
  for (const journey of filteredJourneys) {
    for (const leg of journey.legs) {
      const mode = leg.mode;
      filteredModeCounts[mode] = (filteredModeCounts[mode] ?? 0) + 1;
    }
  }
  // Remove zero counts
  const nonZeroFilteredModeCounts: Partial<Record<Mode, number>> = {};
  for (const mode in filteredModeCounts) {
    if (filteredModeCounts[mode as Mode] > 0) {
      nonZeroFilteredModeCounts[mode as Mode] =
        filteredModeCounts[mode as Mode];
    }
  }
  const filteredModesAvailable: Mode[] = Object.keys(
    nonZeroFilteredModeCounts,
  ).map((mode) => mode as Mode);
  const filteredCandidatesByMode: Partial<Record<Mode, number>> = {};
  for (const mode of filteredModesAvailable) {
    filteredCandidatesByMode[mode] = nonZeroFilteredModeCounts[mode];
  }

  const narrative = buildNarrative(
    ranked,
    directCount,
    viaHubCount,
    structuralCount,
    availableCount,
    partialCount,
    viaTwoHubCount,
    viaThreeHubCount,
  );

  let pagedResults = ranked;
  let pagination = undefined;
  if (ranked) {
    const total = ranked.all.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    pagedResults = {
      ...ranked,
      all: ranked.all.slice(start, start + pageSize),
      confirmedOnly: ranked.confirmedOnly.slice(0, 20),
    };
    pagination = { page: safePage, pageSize, total, totalPages };
  }

  // Determine the primary mode for the response based on filtered results
  let primaryMode: Mode = "train"; // default fallback
  if (filteredJourneys.length > 0) {
    // Count modes in the filtered results to determine the most common one
    const modeCounts: Record<Mode, number> = { train: 0, bus: 0, flight: 0 };
    for (const journey of filteredJourneys) {
      for (const leg of journey.legs) {
        const mode = leg.mode;
        modeCounts[mode] = (modeCounts[mode] ?? 0) + 1;
      }
    }

    // Find the mode with the highest count
    let maxCount = 0;
    for (const mode in modeCounts) {
      if (modeCounts[mode as Mode] > maxCount) {
        maxCount = modeCounts[mode as Mode];
        primaryMode = mode as Mode;
      }
    }
  }
  // If no filtered results, fall back to the original logic
  else if (modesAvailable.length === 1) {
    // Single mode available - use that mode
    primaryMode = modesAvailable[0];
  } else if (modesAvailable.length > 1) {
    // Multiple modes available - use the mode with the most candidates
    let maxCount = 0;
    for (const mode of modesAvailable) {
      const count = candidatesByMode[mode] ?? 0;
      if (count > maxCount) {
        maxCount = count;
        primaryMode = mode;
      }
    }
  }

  return {
    from,
    to,
    date,
    travelClass,
    quota,
    mode: primaryMode,
    modesAvailable: filteredModesAvailable,
    candidatesByMode: filteredCandidatesByMode,
    graph,
    maxConnections,
    candidates: {
      direct: directCount,
      oneConnection: viaHubCount,
      twoConnection: viaTwoHubCount,
      threeConnection: viaThreeHubCount,
    },
    fullyConfirmedCount: ranked?.confirmedOnly.length ?? 0,
    seatSummary: summarizeSeats(filteredJourneys),
    narrative,
    suggestion,
    warnings: [
      ...(doorEvaluation?.warnings || []),
      ...(graph.searchLimits?.limited
        ? [
            "Connection exploration reached its computation limit. Direct services and a diverse set of connecting candidates are retained; this is not an exhaustive list of combinations.",
          ]
        : []),
    ],
    doorEvaluatedCount: doorEvaluation?.evaluated,
    results: pagedResults,
    mapOverview: buildMapOverview(ranked),
    overviewJourneys: leadingAvailableJourneys(ranked?.all ?? []),
    pagination,
    partial: annotatedPartial,
  };
}

/** Parses+clamps the query params shared by both /api/search and /api/search/multi. */
export function parseCommonParams(searchParams: URLSearchParams) {
  const travelClass = searchParams.get("class") ?? "3A";
  const quota = searchParams.get("quota") ?? "GN";
  const maxHubs = Math.min(
    100,
    Math.max(1, Number(searchParams.get("maxHubs") ?? "10") || 10),
  );
  const legacyTwoHub = searchParams.get("twoHub") === "1";
  const maxConnectionsRaw = Number(
    searchParams.get("maxConnections") ?? (legacyTwoHub ? "2" : "2"),
  );
  const maxConnections = ([1, 2, 3] as const).includes(
    maxConnectionsRaw as 1 | 2 | 3,
  )
    ? (maxConnectionsRaw as 1 | 2 | 3)
    : 2;
  const pageSize = Math.min(
    50,
    Math.max(1, Number(searchParams.get("pageSize") ?? "10") || 10),
  );

  // Which mode(s) the frontend wants this search to actually query. Comma
  // list, e.g. "train,bus". Omitted, empty, or explicitly "all" all mean
  // the same thing: search every mode with a registered provider (see
  // lib/providers/registry.ts) — this is how the FE's mode toggle (All /
  // Train only / Bus only / ...) reaches the backend, distinct from
  // app/components/ModeSelector.tsx's after-the-fetch display filter.
  const modesRaw = (searchParams.get("modes") ?? "").trim().toLowerCase();
  const modes: Mode[] | undefined =
    !modesRaw || modesRaw === "all"
      ? undefined
      : modesRaw
          .split(",")
          .map((m) => m.trim())
          .filter(
            (m): m is Mode => m === "train" || m === "bus" || m === "flight",
          );

  // Guard against a malformed `modes` value (e.g. "modes=foo") resolving to
  // an empty array, which would otherwise search nothing at all and look
  // like a bug rather than a bad request.
  const safeModes = modes && modes.length > 0 ? modes : undefined;

  // Parse filter parameters
  const sortRaw = searchParams.get("sort") ?? "best";
  const sort = (
    ["best", "cheapest", "fastest", "fewestChanges"] as const
  ).includes(sortRaw as SortKey)
    ? (sortRaw as SortKey)
    : "best";

  const connectionsRaw = searchParams.get("connections") ?? "any";
  const connections = (
    ["any", "direct", "oneChange", "twoChanges", "threeChanges"] as const
  ).includes(connectionsRaw as ConnectionFilter)
    ? (connectionsRaw as ConnectionFilter)
    : "any";

  const confirmedOnlyRaw = searchParams.get("confirmedOnly");
  const confirmedOnly = confirmedOnlyRaw === "true";

  const departureRaw = searchParams.get("departure") ?? "any";
  const departure = (
    ["any", "morning", "afternoon", "evening", "night"] as const
  ).includes(departureRaw as DepartureWindow)
    ? (departureRaw as DepartureWindow)
    : "any";

  const arrivalRaw = searchParams.get("arrival") ?? "any";
  const arrival = (
    ["any", "morning", "afternoon", "evening", "night"] as const
  ).includes(arrivalRaw as DepartureWindow)
    ? (arrivalRaw as DepartureWindow)
    : "any";

  const maxFareRaw = searchParams.get("maxFare");
  const maxFare =
    maxFareRaw !== null
      ? maxFareRaw === ""
        ? null
        : Number(maxFareRaw)
      : null;

  const maxDurationRaw = searchParams.get("maxDuration");
  const maxDuration =
    maxDurationRaw !== null
      ? maxDurationRaw === ""
        ? null
        : Number(maxDurationRaw)
      : null;

  const transportRaw = searchParams.get("transport") ?? "any";
  const transport = (
    ["any", "train", "bus", "flight", "mixed"] as const
  ).includes(transportRaw as TransportFilter)
    ? (transportRaw as TransportFilter)
    : "any";

  let effectiveModes = safeModes;
  if (transport === "train") {
    effectiveModes = ["train"];
  } else if (transport === "bus") {
    effectiveModes = ["bus"];
  } else if (transport === "flight") {
    effectiveModes = ["flight"];
  }

  return {
    travelClass,
    quota,
    maxHubs,
    maxConnections,
    pageSize,
    modes: effectiveModes,
    sort,
    connections,
    confirmedOnly,
    departure,
    arrival,
    maxFare,
    maxDuration,
    transport,
  };
}
