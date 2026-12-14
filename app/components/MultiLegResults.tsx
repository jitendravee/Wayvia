"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Fragment } from "react";
import { List, MapPinned, RefreshCw } from "lucide-react";
import JourneyCard from "./JourneyCard";
import type { DoorPreferences } from "@/lib/door-to-door/types";
import OverviewMap from "./OverviewMap";
import PartialMatchCard from "./PartialMatchCard";
import FiltersBar from "./FiltersBar";
import Pagination from "./Pagination";
import LegTabs, { LegTabItem } from "./LegTabs";
import {
  DEFAULT_FILTERS,
  FilterState,
  maxDurationInSet,
  maxFareInSet,
  tagFor,
  buildLeadList,
  TransportFilter,
} from "./filters";
import {
  rankJourneys,
  journeySeatStatus,
  SEAT_LABEL,
  journeySignature,
} from "@/lib/score";
import type { MultiSearchResponse, SearchResponse, TripLeg } from "../types";
import { useDebouncedArray } from "@/lib/hooks/useDebouncedValue";
import { toSearchParams, fetchSearch, SearchParams } from "@/lib/query/search";
import NoResultsState from "./Noresultsstate";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

interface Props {
  doorPreferences?: DoorPreferences;
  initial: MultiSearchResponse;
  maxHubs: number;
  maxConnections: 1 | 2 | 3;
  pageSize: number;
  initialTransport?: TransportFilter;
}

/**
 * Everything about a leg's *search breadth* (as opposed to display
 * filtering) that the person can refine — class/quota/maxConnections/
 * maxHubs — plus the two things that now ALSO drive the server request:
 * `page` and `filters`. This is the entire client-side state for a leg;
 * the actual results come from TanStack Query (useQueries below), keyed
 * off all of this, so there's no separate "loading"/"data" useState pair
 * to keep in sync by hand anymore.
 */
interface LegQueryState {
  travelClass: string;
  quota: string;
  maxConnections: 1 | 2 | 3;
  maxHubs: number;
  modes: string[];
  page: number;
  filters: FilterState;
}

interface RefineOpts {
  travelClass?: string;
  quota?: string;
  maxConnections?: 1 | 2 | 3;
  maxHubs?: number;
}

/**
 * One trip's results, one leg at a time — whether the trip has 1 leg (an
 * ordinary single search) or several (multi-city). There's no separate
 * "single search" rendering path: a 1-leg trip is just a `MultiSearchResponse`
 * with one entry, LegTabs renders nothing for it, and everything below
 * behaves exactly like an ordinary search result.
 *
 * Filters are GLOBAL, not page-local: changing a filter updates that leg's
 * `filters` state and resets `page` to 1, both of which flow straight into
 * the /api/search query params AND the TanStack Query key (see
 * lib/query/search.ts's toSearchParams / SearchParams). The backend
 * filters the complete candidate set and paginates what's left
 * (lib/searchJourney.ts) — this component only ever renders the page it's
 * given back. It never fetches every page to filter client-side, and it
 * never re-filters `ranked.all` itself — that was the original bug
 * ("results.filter(...)" operating on only the currently loaded page).
 *
 * 2+ legs get a tab strip (LegTabs) above everything else — only the active
 * leg's panel renders, but every leg's query state (and TanStack Query
 * cache entry) lives here via useQueries, so switching tabs back doesn't
 * lose a leg's filters/page or refetch unnecessarily.
 */
export default function MultiLegResults({
  doorPreferences,
  initial,
  maxHubs,
  maxConnections,
  pageSize,
  initialTransport,
}: Props) {
  const [legs] = useState<TripLeg[]>(initial.legs);
  const router = useRouter();
  const pathname = usePathname();
  const routerSearchParams = useSearchParams();

  const initialFilters: FilterState = useMemo(
    () => ({
      ...DEFAULT_FILTERS,
      transport: initialTransport ?? DEFAULT_FILTERS.transport,
    }),
    [initialTransport],
  );

  const [legStates, setLegStates] = useState<LegQueryState[]>(
    initial.results.map((data) => ({
      travelClass: data.travelClass ?? "3A",
      quota: data.quota ?? "GN",
      maxConnections: data.maxConnections ?? maxConnections,
      maxHubs,
      modes:
        initialFilters.transport === "train"
          ? ["train"]
          : initialFilters.transport === "bus"
            ? ["bus"]
            : initialFilters.transport === "flight"
              ? ["flight"]
              : data.modesAvailable && data.modesAvailable.length > 0
                ? data.modesAvailable
                : ["train"],
      page: 1,
      filters: initialFilters,
    })),
  );

  const [activeIndex, setActiveIndex] = useState(0);

  function patchLegState(i: number, patch: Partial<LegQueryState>) {
    setLegStates((prev) =>
      prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
    );
  }
  const singleTransport = legStates[0]?.filters.transport;
  useEffect(() => {
    if (legs.length !== 1) return;
    const liveTransport = singleTransport;
    if (!liveTransport) return;

    const current = new URLSearchParams(routerSearchParams.toString());
    const currentlyInUrl = current.get("transport");
    const desired = liveTransport === "any" ? null : liveTransport;

    if (currentlyInUrl === desired) return; // already in sync, avoid a no-op replace

    if (desired) current.set("transport", desired);
    else current.delete("transport");

    const qs = current.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [legs.length, singleTransport, pathname, router, routerSearchParams]);

  // Debounce only the two continuous slider filters (maxFare/maxDuration) —
  // every other filter (connections, transport, departure/arrival window,
  // confirmed-only, sort) is a single click/tap and refetches immediately.
  // One hook call each (not one per leg, which would break rules-of-hooks
  // for a variable-length leg list) debouncing the whole per-leg array.
  const debouncedMaxFares = useDebouncedArray(
    legStates.map((s) => s.filters.maxFare),
    400,
  );
  const debouncedMaxDurations = useDebouncedArray(
    legStates.map((s) => s.filters.maxDuration),
    400,
  );

  const searchParamsPerLeg: SearchParams[] = legs.map((leg, i) => {
    const s = legStates[i];
    const effectiveFilters: FilterState = {
      ...s.filters,
      maxFare: debouncedMaxFares[i],
      maxDuration: debouncedMaxDurations[i],
    };
    return toSearchParams(
      {
        door: doorPreferences
          ? {
              ...doorPreferences,
              includeFirstMile: i === 0,
              includeLastMile: i === legs.length - 1,
            }
          : undefined,
        from: leg.from,
        to: leg.to,
        date: leg.date,
        travelClass: s.travelClass,
        quota: s.quota,
        maxHubs: s.maxHubs,
        maxConnections: s.maxConnections,
        modes: s.modes as SearchParams["modes"],
        page: s.page,
        pageSize,
      },
      effectiveFilters,
    );
  });

  // Does this leg's current params still match exactly what PageClient's
  // initial fetch (doSearch/doMultiSearch — page 1, DEFAULT_FILTERS) sent?
  // If so, hydrate from the response already in hand instead of refetching
  // it on mount.
  function matchesInitialFetch(
    params: SearchParams,
    leg: TripLeg,
    initialRes?: SearchResponse,
  ): boolean {
    if (!initialRes || !initialRes.results) return false;
    if (params.transport !== "any") {
      const hasViolatingJourney = initialRes.results.all.some((j) => {
        if (params.transport === "mixed") return j.modesUsed.length <= 1;
        return j.modesUsed.length !== 1 || j.modesUsed[0] !== params.transport;
      });
      if (hasViolatingJourney) return false;
    }
    return (
      params.page === 1 &&
      params.sort === initialFilters.sort &&
      params.connections === initialFilters.connections &&
      params.confirmedOnly === initialFilters.confirmedOnly &&
      params.departure === initialFilters.departure &&
      params.arrival === initialFilters.arrival &&
      params.maxFare === initialFilters.maxFare &&
      params.maxDuration === initialFilters.maxDuration &&
      params.transport === initialFilters.transport &&
      params.from === leg.from &&
      params.to === leg.to &&
      params.date === leg.date
    );
  }

  // One query per leg, all declared up front (legs.length is fixed for a
  // given trip) — useQueries is the array-based counterpart to useQuery for
  // exactly this "N independent, parallel queries" shape. The query key
  // includes every server-side filter param plus page, so a filter change
  // (or a page turn) is a genuinely different query/cache entry — never a
  // stale response for the wrong filter being reused.
  const legQueries = useQueries({
    queries: searchParamsPerLeg.map((params, i) => ({
      queryKey: ["journey-search", params] as const,
      queryFn: () => fetchSearch(params),
      initialData: matchesInitialFetch(params, legs[i], initial.results[i])
        ? initial.results[i]
        : undefined,
      staleTime: 60000,
      refetchOnWindowFocus: false,
      // Keep the previous page's results on screen (instead of flashing to
      // a loading state) while a filter/page change is in flight.
      placeholderData: (prev: SearchResponse | undefined) => prev,
    })),
  });

  const tabs: LegTabItem[] = legs.map((leg, i) => ({
    key: String(i),
    label: `Leg ${i + 1}`,
    sublabel: `${leg.from} → ${leg.to}`,
  }));

  const activeQuery = legQueries[activeIndex];
  const activeState = legStates[activeIndex];
  const activeData = activeQuery.data ?? initial.results[activeIndex];

  return (
    <div>
      <LegTabs
        tabs={tabs}
        active={String(activeIndex)}
        onChange={(k) => setActiveIndex(Number(k))}
      />

      <LegPanel
        doorPreferences={{
          boardingBufferMin: 30,
          ...doorPreferences,
          includeFirstMile: activeIndex === 0,
          includeLastMile: activeIndex === legs.length - 1,
        }}
        leg={legs[activeIndex]}
        data={activeData}
        loading={activeQuery.isFetching}
        refreshError={
          activeQuery.error instanceof Error
            ? activeQuery.error.message
            : undefined
        }
        onRefresh={() => {
          void activeQuery.refetch();
        }}
        filters={activeState.filters}
        maxHubs={activeState.maxHubs}
        onFiltersChange={(filters) =>
          patchLegState(activeIndex, { filters, page: 1 })
        }
        onRefine={(next: RefineOpts) =>
          patchLegState(activeIndex, {
            ...(next.travelClass !== undefined
              ? { travelClass: next.travelClass }
              : {}),
            ...(next.quota !== undefined ? { quota: next.quota } : {}),
            ...(next.maxConnections !== undefined
              ? { maxConnections: next.maxConnections }
              : {}),
            ...(next.maxHubs !== undefined ? { maxHubs: next.maxHubs } : {}),
            // A refine changes the underlying candidate set out from under
            // the person — same as before, drop whatever display filter
            // they'd picked for the old set, and go back to page 1.
            filters: DEFAULT_FILTERS,
            page: 1,
          })
        }
        onPageChange={(page) => patchLegState(activeIndex, { page })}
      />
    </div>
  );
}
function LegPanel({
  doorPreferences,
  leg,
  data,
  loading,
  filters,
  maxHubs,
  onFiltersChange,
  onRefine,
  onPageChange,
  onRefresh,
  refreshError,
}: {
  doorPreferences?: DoorPreferences;
  leg: TripLeg;
  data: SearchResponse;
  loading: boolean;
  filters: FilterState;
  maxHubs: number;
  onFiltersChange: (f: FilterState) => void;
  onRefine: (next: RefineOpts) => void;
  onPageChange: (page: number) => void;
  onRefresh: () => void;
  refreshError?: string;
}) {
  const ranked = data.results;
  const page = data.pagination?.page ?? 1;

  const [mobileView, setMobileView] = useState<"list" | "map">("list");
  const [selectedRank, setSelectedRank] = useState<number | null>(null);
  const [hoveredRank, setHoveredRank] = useState<number | null>(null);

  // Client-side safety filter: ensure journeys strictly match filters.transport
  const effectiveRanked = useMemo(() => {
    if (!ranked) return null;
    if (filters.transport === "any") return ranked;
    const matchingAll = ranked.all.filter((j) => {
      if (filters.transport === "mixed") return j.modesUsed.length > 1;
      return j.modesUsed.length === 1 && j.modesUsed[0] === filters.transport;
    });
    if (matchingAll.length === ranked.all.length) return ranked;
    if (matchingAll.length === 0) return null;
    return rankJourneys(matchingAll, filters.sort);
  }, [ranked, filters.transport, filters.sort]);

  const fareCeiling = useMemo(
    () => (effectiveRanked ? maxFareInSet(effectiveRanked.all) : 0),
    [effectiveRanked],
  );
  const durationCeiling = useMemo(
    () => (effectiveRanked ? maxDurationInSet(effectiveRanked.all) : 0),
    [effectiveRanked],
  );

  const hasFilterableSet =
    effectiveRanked !== null &&
    (effectiveRanked.all.length > 1 ||
      (data.pagination !== undefined && data.pagination.total > 1));

  const effectiveMapOverview = useMemo(() => {
    if (!data.mapOverview) return [];
    if (filters.transport === "any") return data.mapOverview;
    return data.mapOverview.filter((entry) => {
      if (filters.transport === "mixed") return entry.modes.length > 1;
      return entry.modes.length === 1 && entry.modes[0] === filters.transport;
    });
  }, [data.mapOverview, filters.transport]);

  const hasMap = page === 1 && effectiveMapOverview.length > 0;

  const suggestion = (
    data as unknown as {
      suggestion?: { message: string; nextConnections: 1 | 2 | 3 };
    }
  ).suggestion;
  const displayList = useMemo(() => {
    if (!effectiveRanked) return [];
    if (page !== 1) {
      // Later pages: no curated lead cards, just tag each journey relative
      // to the whole set (cheapest/fastest may still appear here if they
      // land on a later page after filtering).
      return effectiveRanked.all.map((j) => ({
        journey: j,
        tag: tagFor(j, effectiveRanked),
      }));
    }
    return buildLeadList(effectiveRanked);
  }, [effectiveRanked, page]);
  return (
    <section>
      {!!data.warnings?.length && (
        <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs leading-5 text-amber-950">
          {data.warnings.map((warning, i) => (
            <p key={i}>{warning}</p>
          ))}
        </div>
      )}

      <div
        aria-label="Seat availability summary"
        aria-busy={loading}
        className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-950">
              Available seats first
            </h2>
            <p className="mt-1 text-sm text-slate-700">
              {data.seatSummary
                ? `${data.seatSummary.available} journeys with seats on every leg · ${data.seatSummary.total} matching candidates`
                : "Every intercity leg must report available seats to enter the first group."}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              {leg.date} · {data.travelClass || "3A"} · {data.quota || "GN"}.
              Price, speed and changes sort within each seat group.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="wayvaya-button-secondary"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            {loading ? "Checking seats…" : "Refresh availability"}
          </button>
        </div>
        {data.seatSummary && (
          <p className="mt-3 text-xs leading-5 text-slate-600">
            {data.seatSummary.rac} RAC · {data.seatSummary.waitlist} waitlisted
            · {data.seatSummary.unknown} unknown ·{" "}
            {data.seatSummary.unavailable} unavailable ·{" "}
            {data.seatSummary.infeasible} connections that do not fit.
            {data.seatSummary.checkedAt && (
              <>
                {" "}
                Observed{" "}
                {new Date(data.seatSummary.checkedAt).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: false,
                })}{" "}
                IST. Recheck when booking.
              </>
            )}
          </p>
        )}
        <p className="mt-2 text-xs leading-5 text-slate-600">
          Search includes direct, connecting and supported split-ticket options
          within the selected junction and provider limits.
        </p>
        {!loading &&
          data.seatSummary?.available === 0 &&
          (data.maxConnections ?? 2) < 3 && (
            <button
              type="button"
              className="wayvaya-button-secondary mt-3"
              onClick={() =>
                onRefine({
                  maxConnections: ((data.maxConnections ?? 2) + 1) as 2 | 3,
                })
              }
            >
              Search more connections
            </button>
          )}
        {loading && (
          <p role="status" className="mt-2 text-xs text-violet">
            Updating seat observations and ranking; previous results remain
            visible until the search completes.
          </p>
        )}
        {refreshError && (
          <p role="alert" className="mt-2 text-xs text-red-700">
            The latest check failed: {refreshError}. Any cards still shown are
            from the previous check.
          </p>
        )}
      </div>
      {/* FiltersBar is deliberately NOT gated behind `ranked` — a leg with
          zero results is exactly when class/quota/junctions need to be
          reachable, since they're the way to retry with different search
          parameters. Only the results list + map below stay gated. */}
      <FiltersBar
        filters={filters}
        onChange={onFiltersChange}
        fareCeiling={fareCeiling}
        durationCeiling={durationCeiling}
        resultCount={
          filters.transport === "any"
            ? (data.pagination?.total ??
              (effectiveRanked ? effectiveRanked.all.length : 0))
            : effectiveRanked
              ? effectiveRanked.all.length
              : 0
        }
        travelClass={data.travelClass ?? "3A"}
        quota={data.quota ?? "GN"}
        maxHubs={maxHubs}
        maxConnections={data.maxConnections ?? 2}
        onRefine={onRefine}
        refining={loading}
      />
      {!effectiveRanked && (
        <NoResultsState
          from={data.from}
          to={data.to}
          date={leg.date}
          partialCount={data.partial?.length ?? 0}
          partialAnchorId="partial-matches"
          suggestion={suggestion}
          onWidenSearch={
            suggestion
              ? () => onRefine({ maxConnections: suggestion.nextConnections })
              : undefined
          }
          loading={loading}
        />
      )}
      {effectiveRanked && (
        <>
          {hasMap && (
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 md:hidden pointer-events-auto">
              <div className="inline-flex items-center rounded-full border border-border/80 bg-white/95 p-1 shadow-xl shadow-ink/15 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => {
                    setMobileView("list");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-mono text-[12px] font-semibold transition-all ${
                    mobileView === "list"
                      ? "bg-violet text-white shadow-sm"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <List
                    size={13}
                    className={
                      mobileView === "list" ? "text-white" : "text-ink-dim"
                    }
                  />
                  List ({displayList.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileView("map");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 font-mono text-[12px] font-semibold transition-all ${
                    mobileView === "map"
                      ? "bg-violet text-white shadow-sm"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <MapPinned
                    size={13}
                    className={
                      mobileView === "map" ? "text-white" : "text-ink-dim"
                    }
                  />
                  Map View
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-6 lg:grid lg:grid-cols-12 lg:items-start pb-20 md:pb-0">
            <div
              className={`w-full ${
                hasMap ? "lg:col-span-7 xl:col-span-7" : "lg:col-span-12"
              } ${hasMap && mobileView !== "list" ? "hidden md:block" : ""}`}
            >
              <div className="space-y-3">
                {displayList.map(({ journey, tag }, i) => (
                  <Fragment
                    key={journey.journeyId || journeySignature(journey)}
                  >
                    {(i === 0 ||
                      journeySeatStatus(displayList[i - 1].journey) !==
                        journeySeatStatus(journey) ||
                      (displayList[i - 1].journey.connectionSupport !==
                        "infeasible" &&
                        journey.connectionSupport === "infeasible")) && (
                      <h3 className="pt-2 text-sm font-semibold text-slate-800">
                        {journey.connectionSupport === "infeasible"
                          ? "Connections that do not fit"
                          : SEAT_LABEL[journeySeatStatus(journey)]}
                      </h3>
                    )}
                    <JourneyCard
                      doorPreferences={doorPreferences}
                      journey={journey}
                      tag={tag}
                      rank={i + 1}
                      isHighlighted={(hoveredRank ?? selectedRank) === i + 1}
                      onMouseEnter={() => setHoveredRank(i + 1)}
                      onMouseLeave={() => setHoveredRank(null)}
                      searchDate={leg.date}
                    />
                  </Fragment>
                ))}
              </div>

              {hasFilterableSet && data.pagination && (
                <>
                  <Pagination
                    page={data.pagination.page}
                    totalPages={data.pagination.totalPages}
                    onChange={onPageChange}
                    disabled={loading}
                  />
                  <div className="mt-2 text-center font-mono text-[11px] text-ink-dim">
                    {data.pagination.total} total route
                    {data.pagination.total === 1 ? "" : "s"} found · page{" "}
                    {data.pagination.page} of {data.pagination.totalPages}
                  </div>
                </>
              )}
            </div>

            {hasMap && (
              <div
                className={`w-full lg:col-span-5 xl:col-span-5 lg:sticky lg:top-24 ${
                  mobileView !== "map" ? "hidden md:block" : ""
                }`}
              >
                <OverviewMap
                  entries={effectiveMapOverview}
                  activeRouteRank={hoveredRank ?? selectedRank}
                  onSelectRouteRank={(rank) => {
                    setSelectedRank(rank);
                    const el = document.getElementById(`journey-card-${rank}`);
                    if (el) {
                      el.scrollIntoView({
                        behavior: "smooth",
                        block: "center",
                      });
                    }
                  }}
                />
              </div>
            )}
          </div>
        </>
      )}
      {page === 1 && data.partial && data.partial.length > 0 && (
        <div id="partial-matches" className="mb-6 scroll-mt-24">
          <div className="mb-2.5 font-mono text-[11px] uppercase tracking-wider text-ink-muted">
            Partway-there matches — real trains covering part of this leg
          </div>
          <div className="space-y-3">
            {data.partial.map((p, i) => (
              <PartialMatchCard
                key={`${p.type}-${p.hub}-${p.leg.trainNo}-${i}`}
                match={p}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
