"use client";

import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  useCallback,
} from "react";
import { useQueries } from "@tanstack/react-query";

import {
  List,
  MapPinned,
  RefreshCw,
  SlidersHorizontal,
  Check,
  ChevronDown,
  ArrowRight,
} from "lucide-react";
import JourneyCard from "./JourneyCard";
import type { DoorPreferences } from "@/lib/door-to-door/types";
import JourneyMap from "./JourneyMap";
import JourneyComparison from "./JourneyComparison";
import {
  filterLeg,
  refineLeg,
  sameSearchRequest,
  type LegQueryState,
  type RefineOpts,
} from "@/lib/journey/filter-state";
import JourneyInspector, { type JourneyDraft } from "./JourneyInspector";
import MobileJourneySheet from "./MobileJourneySheet";
import PartialMatchCard from "./PartialMatchCard";
import FiltersBar from "./FiltersBar";
import Pagination from "./Pagination";
import LegTabs, { LegTabItem } from "./LegTabs";
import {
  DEFAULT_FILTERS,
  resetFilters,
  activeFilterCount,
  FilterState,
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
  onSettingsChange?: (
    settings: RefineOpts & { transport: TransportFilter },
  ) => void;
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
  onSettingsChange,
}: Props) {
  const [legs] = useState<TripLeg[]>(initial.legs);
  const [initialDoorPreferences] = useState(doorPreferences);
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

  const [initialLegStates] = useState<LegQueryState[]>(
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
              : ["train", "bus"],
      page: 1,
      filters: initialFilters,
    })),
  );

  const [legStates, setLegStates] = useState(initialLegStates);
  const [activeIndex, setActiveIndex] = useState(0);

  function patchLegState(i: number, patch: Partial<LegQueryState>) {
    setLegStates((prev) =>
      prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
    );
  }
  const singleTransport = legStates[0]?.filters.transport;
  const singleClass = legStates[0]?.travelClass;
  const singleQuota = legStates[0]?.quota;
  const singleHubs = legStates[0]?.maxHubs;
  const singleConnections = legStates[0]?.maxConnections;
  useEffect(() => {
    onSettingsChange?.({
      travelClass: singleClass,
      quota: singleQuota,
      maxHubs: singleHubs,
      maxConnections: singleConnections,
      transport: singleTransport,
    });
  }, [
    onSettingsChange,
    singleClass,
    singleQuota,
    singleHubs,
    singleConnections,
    singleTransport,
  ]);
  useEffect(() => {
    if (legs.length !== 1) return;
    const liveTransport = singleTransport;
    if (!liveTransport) return;

    const current = new URLSearchParams(routerSearchParams.toString());
    const currentlyInUrl = current.get("transport");
    const desired = liveTransport === "any" ? null : liveTransport;

    const modes =
      liveTransport === "train"
        ? "train"
        : liveTransport === "bus"
          ? "bus"
          : "train,bus";
    if (
      currentlyInUrl === desired &&
      current.get("class") === singleClass &&
      current.get("quota") === singleQuota &&
      current.get("modes") === modes
    )
      return;
    current.set("class", singleClass);
    current.set("quota", singleQuota);
    current.set("modes", modes);

    if (desired) current.set("transport", desired);
    else current.delete("transport");

    const qs = current.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [
    legs.length,
    singleTransport,
    singleClass,
    singleQuota,
    pathname,
    router,
    routerSearchParams,
  ]);

  const searchParamsPerLeg: SearchParams[] = legs.map((leg, i) => {
    const s = legStates[i];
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
      s.filters,
    );
  });

  const initialParams = legs.map((leg, i) =>
    toSearchParams(
      {
        ...leg,
        pageSize,
        page: 1,
        travelClass: initialLegStates[i].travelClass,
        quota: initialLegStates[i].quota,
        maxHubs: initialLegStates[i].maxHubs,
        maxConnections: initialLegStates[i].maxConnections,
        door: initialDoorPreferences
          ? {
              ...initialDoorPreferences,
              includeFirstMile: i === 0,
              includeLastMile: i === legs.length - 1,
            }
          : undefined,
        modes: initialLegStates[i].modes as SearchParams["modes"],
      },
      initialLegStates[i].filters,
    ),
  );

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
      initialData: sameSearchRequest(params, initialParams[i])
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
        travelClass={activeState.travelClass}
        quota={activeState.quota}
        maxConnections={activeState.maxConnections}
        onFiltersChange={(filters) =>
          setLegStates((prev) =>
            prev.map((state, i) =>
              i === activeIndex ? filterLeg(state, filters) : state,
            ),
          )
        }
        onRefine={(next: RefineOpts) =>
          setLegStates((prev) =>
            prev.map((state, i) =>
              i === activeIndex ? refineLeg(state, next) : state,
            ),
          )
        }
        onPageChange={(page) => patchLegState(activeIndex, { page })}
      />
    </div>
  );
}
const subscribeMobile = (callback: () => void) => {
  const query = window.matchMedia("(max-width: 1023px)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
};
const mobileSnapshot = () => window.matchMedia("(max-width: 1023px)").matches;
function LegPanel({
  doorPreferences,
  leg,
  data,
  loading,
  filters,
  maxHubs,
  travelClass,
  quota,
  maxConnections,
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
  travelClass: string;
  quota: string;
  maxConnections: 1 | 2 | 3;
  onFiltersChange: (f: FilterState) => void;
  onRefine: (next: RefineOpts) => void;
  onPageChange: (page: number) => void;
  onRefresh: () => void;
  refreshError?: string;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null),
    [view, setView] = useState<"map" | "timeline">("map"),
    [sheetOpen, setSheetOpen] = useState(false),
    [mapExpanded, setMapExpanded] = useState(false),
    [advancedOpen, setAdvancedOpen] = useState(false);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, JourneyDraft>>({});
  const rememberSaved = useCallback(
    (id: string) => setSavedKeys((prev) => new Set(prev).add(id)),
    [],
  );
  const rememberDraft = useCallback(
    (id: string, draft: JourneyDraft) =>
      setDrafts((prev) => ({ ...prev, [id]: draft })),
    [],
  );
  const isMobile = useSyncExternalStore(
    subscribeMobile,
    mobileSnapshot,
    () => false,
  );
  const effectiveRanked = useMemo(() => {
    const ranked = data.results;
    if (!ranked || filters.transport === "any") return ranked;
    const matching = ranked.all.filter((j) =>
      filters.transport === "mixed"
        ? j.modesUsed.length > 1
        : j.modesUsed.length === 1 && j.modesUsed[0] === filters.transport,
    );
    return matching.length === ranked.all.length
      ? ranked
      : rankJourneys(matching, filters.sort);
  }, [data.results, filters.transport, filters.sort]);
  const page = data.pagination?.page ?? 1;
  const displayList = useMemo(
    () => (effectiveRanked ? buildLeadList(effectiveRanked) : []),
    [effectiveRanked],
  );
  const index = displayList.findIndex(
      ({ journey }) => journeySignature(journey) === selectedKey,
    ),
    selectedIndex = index < 0 ? 0 : index;
  const selected = displayList[selectedIndex]?.journey,
    summary = data.seatSummary;
  const count = data.pagination?.total ?? displayList.length;
  const appliedFilters = activeFilterCount(filters);
  function inspect(journey: typeof selected, nextView: "map" | "timeline") {
    if (!journey) return;
    setSelectedKey(journeySignature(journey));
    setView(nextView);
    if (isMobile) setSheetOpen(true);
  }
  const inspector = selected ? (
    <JourneyInspector
      key={selected.journeyId || journeySignature(selected)}
      journey={selected}
      initiallySaved={savedKeys.has(
        selected.journeyId || journeySignature(selected),
      )}
      initialDraft={drafts[selected.journeyId || journeySignature(selected)]}
      onSaved={rememberSaved}
      onDraftChange={rememberDraft}
      rank={selectedIndex + 1}
      date={leg.date}
      travelClass={data.travelClass}
      quota={data.quota}
      preferences={doorPreferences}
      view={view}
      onViewChange={setView}
      onClose={isMobile ? () => setSheetOpen(false) : undefined}
    />
  ) : null;
  return (
    <section className="wv-results" aria-label="Journey options">
      <div
        className="wv-results-heading"
        aria-label="Seat availability summary"
        aria-busy={loading}
      >
        <div>
          <span className="wv-eyebrow">YOUR ROUTE OPTIONS</span>
          <h2>
            {summary?.available
              ? `${summary.available} ways with available seats`
              : count
                ? "Let’s find your best connection"
                : "Try another way"}
          </h2>
          <p>
            {data.from} <ArrowRight size={13} /> {data.to}{" "}
            <span>
              ·{" "}
              {new Date(leg.date + "T12:00:00Z").toLocaleDateString("en-IN", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}{" "}
              {filters.transport === "bus"
                ? "· Bus services"
                : `· Train class ${travelClass} · ${quota}`}
            </span>
          </p>
        </div>
        <button
          type="button"
          className="wv-refresh"
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          {loading ? "Checking seats…" : "Refresh availability"}
        </button>
      </div>
      <div className="wv-result-tools">
        <div
          className="wv-sort-pills"
          aria-label="Sort within availability groups"
        >
          {[
            { key: "best", label: "Best with seats" },
            { key: "fastest", label: "Fastest" },
            { key: "cheapest", label: "Lowest fare" },
            { key: "fewestChanges", label: "Fewest changes" },
          ].map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filters.sort === option.key}
              disabled={loading}
              onClick={() =>
                onFiltersChange({
                  ...filters,
                  sort: option.key as FilterState["sort"],
                })
              }
            >
              {option.key === "best" && <Check size={12} />} {option.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="wv-filter-button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen(!advancedOpen)}
        >
          <SlidersHorizontal size={14} />
          {filters.transport === "bus"
            ? "Bus filters"
            : filters.transport === "train"
              ? "Train filters"
              : "Journey filters"}
          {appliedFilters > 0 && (
            <span className="wv-filter-count" aria-hidden="true">
              {appliedFilters}
            </span>
          )}
        </button>
        <div className="wv-mobile-view-switch">
          <button
            type="button"
            aria-pressed={!mapExpanded}
            onClick={() => setMapExpanded(false)}
          >
            <List size={14} />
            Routes
          </button>
          <button
            type="button"
            aria-pressed={mapExpanded}
            onClick={() => setMapExpanded(true)}
          >
            <MapPinned size={14} />
            Map
          </button>
        </div>
      </div>
      <div
        className="wv-transport-pills"
        role="group"
        aria-label="Journey transport"
      >
        {(
          [
            { value: "any", label: "All transport" },
            { value: "train", label: "Train" },
            { value: "bus", label: "Bus" },
            { value: "mixed", label: "Train + bus" },
          ] as const
        ).map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={loading}
            aria-pressed={filters.transport === option.value}
            onClick={() =>
              onFiltersChange({ ...filters, transport: option.value })
            }
          >
            {option.label}
          </button>
        ))}
      </div>
      {advancedOpen && (
        <div className="wv-advanced-filters">
          <FiltersBar
            filters={filters}
            onChange={onFiltersChange}
            resultCount={count}
            travelClass={travelClass}
            quota={quota}
            maxHubs={maxHubs}
            maxConnections={maxConnections}
            onRefine={onRefine}
            refining={loading}
          />
        </div>
      )}
      <div className="wv-search-context">
        <span>
          <i className="wv-status-dot" />
          {summary?.available ?? 0} all-leg available{" "}
          <span className="wv-context-count">
            / {count.toLocaleString("en-IN")} combinations
          </span>
        </span>
        {summary?.checkedAt && (
          <span>
            Checked{" "}
            {new Date(summary.checkedAt).toLocaleTimeString("en-IN", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}{" "}
            IST
          </span>
        )}
        <details>
          <summary>
            Coverage & search notes <ChevronDown size={11} />
          </summary>
          <div>
            <p>
              Available seats first, then RAC, waitlisted, unknown and
              unavailable. Sorting applies within each group. Recheck seats when
              booking.
            </p>
            {summary && (
              <p>
                {summary.rac} RAC · {summary.waitlist} waitlisted ·{" "}
                {summary.unknown} unknown · {summary.unavailable} unavailable ·{" "}
                {summary.infeasible} infeasible.
              </p>
            )}
            {data.warnings?.map((warning, i) => (
              <p key={i}>{warning}</p>
            ))}
          </div>
        </details>
      </div>
      {loading && (
        <p role="status" className="wv-result-status">
          Checking fresh seats and connections. Previous results remain visible
          until this search completes.
        </p>
      )}
      {refreshError && (
        <p role="alert" className="wv-result-error">
          The latest check failed: {refreshError}. Cards still shown are from
          the previous check.
        </p>
      )}
      {!effectiveRanked &&
        !loading &&
        (appliedFilters > 0 ||
          filters.transport === "bus" ||
          filters.transport === "mixed") && (
          <div className="wv-empty-filters">
            <h3>
              {appliedFilters
                ? "No journeys match these filters"
                : `No ${filters.transport === "bus" ? "bus" : "train + bus"} journeys returned`}
            </h3>
            <p>
              {appliedFilters
                ? "Try a wider time window, fare limit or duration. Your transport and train preferences will stay selected."
                : "Try another date or transport option. Review coverage notes for missing provider data; an empty result does not mean no service exists."}
            </p>
            {appliedFilters > 0 && (
              <button
                type="button"
                onClick={() => onFiltersChange(resetFilters(filters.transport))}
              >
                Reset filters
              </button>
            )}
            <button type="button" onClick={() => setAdvancedOpen(true)}>
              Review filters
            </button>
          </div>
        )}
      {!effectiveRanked &&
        !loading &&
        appliedFilters === 0 &&
        filters.transport !== "bus" &&
        filters.transport !== "mixed" && (
          <NoResultsState
            from={data.from}
            to={data.to}
            date={leg.date}
            partialCount={data.partial?.length ?? 0}
            partialAnchorId="partial-matches"
            suggestion={data.suggestion ?? undefined}
            onWidenSearch={
              data.suggestion
                ? () =>
                    onRefine({
                      maxConnections: data.suggestion!.nextConnections,
                    })
                : undefined
            }
            loading={loading}
          />
        )}
      <JourneyComparison
        journeys={
          data.overviewJourneys ?? displayList.map(({ journey }) => journey)
        }
        preferences={doorPreferences}
        selectedKey={selected ? journeySignature(selected) : null}
        disabled={loading}
        onSelect={(journey) => {
          setSelectedKey(journeySignature(journey));
          // The overview is global; its five leading available options live on page 1.
          if (page !== 1) onPageChange(1);
          setView("map");
          if (isMobile && page === 1) setSheetOpen(true);
        }}
      />
      {selected && (
        <div
          className={`wv-journey-workspace ${mapExpanded ? "mobile-map-expanded" : ""}`}
        >
          {isMobile && (
            <div className="wv-mobile-map">
              <JourneyMap
                journey={selected}
                preferences={doorPreferences}
                compact={!mapExpanded}
              />
              <button
                type="button"
                className="wv-map-preview"
                onClick={() => inspect(selected, "timeline")}
              >
                <span>
                  <strong>
                    Option {selectedIndex + 1} ·{" "}
                    {journeySeatStatus(selected) === "available"
                      ? "Seats available"
                      : "Review seat status"}
                  </strong>
                  <small>
                    {selected.legs.map((l) => l.trainNo).join(" → ")} · Open the
                    full journey
                  </small>
                </span>
                <ArrowRight size={17} />
              </button>
            </div>
          )}
          <div className="wv-option-list">
            <div className="wv-list-heading">
              <h3>Available seats first</h3>
              <span>{displayList.length} options on this page</span>
            </div>
            {displayList.map(({ journey }, i) => (
              <div key={journey.journeyId || journeySignature(journey)}>
                {i > 0 &&
                  journeySeatStatus(displayList[i - 1].journey) !==
                    journeySeatStatus(journey) && (
                    <p className="wv-seat-group-label">
                      {SEAT_LABEL[journeySeatStatus(journey)]}
                    </p>
                  )}
                <JourneyCard
                  journey={journey}
                  rank={i + 1}
                  searchDate={leg.date}
                  doorPreferences={doorPreferences}
                  isHighlighted={i === selectedIndex}
                  onInspect={(next) => inspect(journey, next)}
                />
              </div>
            ))}
            {data.pagination && data.pagination.totalPages > 1 && (
              <Pagination
                page={page}
                totalPages={data.pagination.totalPages}
                onChange={(next) => {
                  onPageChange(next);
                  setSelectedKey(null);
                }}
                disabled={loading}
              />
            )}
            <p className="wv-page-count">
              {count.toLocaleString("en-IN")} matching combinations · Page{" "}
              {page} of {data.pagination?.totalPages ?? 1}
            </p>
            {!loading &&
              summary?.available === 0 &&
              filters.transport === "train" &&
              maxConnections < 3 && (
                <button
                  type="button"
                  className="wayvaya-button-secondary w-full"
                  onClick={() =>
                    onRefine({
                      maxConnections: (maxConnections + 1) as 2 | 3,
                    })
                  }
                >
                  Search more connections <ArrowRight size={13} />
                </button>
              )}
          </div>
          {!isMobile && (
            <aside className="wv-desktop-inspector">{inspector}</aside>
          )}
          {isMobile && (
            <MobileJourneySheet
              open={sheetOpen}
              onClose={() => setSheetOpen(false)}
            >
              {inspector}
            </MobileJourneySheet>
          )}
        </div>
      )}
      {page === 1 && !!data.partial?.length && (
        <details id="partial-matches" className="wv-partial">
          <summary>Services covering part of your journey</summary>
          {data.partial.map((match, i) => (
            <PartialMatchCard key={`${match.hub}-${i}`} match={match} />
          ))}
        </details>
      )}
    </section>
  );
}
