"use client";
/* eslint-disable react-hooks/set-state-in-effect -- Hydrate the existing share-link search contract once on mount. */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import SearchForm, {
  ALL_SEARCH_MODES,
  SearchFormValues,
} from "../components/SearchForm";
import { StopEntry } from "../components/JourneyStopsForm";
import SearchProgressLoader from "../components/SearchProgressLoader";
import MultiLegResults from "../components/MultiLegResults";
import {
  DEFAULT_FILTERS,
  FilterState,
  TransportFilter,
} from "../components/filters";
import { MultiSearchResponse, TripLeg } from "../types";
import { todayIso } from "@/lib/date";
import { plannedJourney } from "@/lib/query/plannedJourney";
import CoveragePanel from "./CoveragePanel";
import ActiveTrips from "./ActiveTrips";
import { Route, MapPin, ShieldCheck } from "lucide-react";
const PAGE_SIZE = 10;

export function PageInner() {
  const [form, setForm] = useState<SearchFormValues>({
    from: "NDLS",
    to: "BCT",
    date: todayIso(),
    travelClass: "3A",
    quota: "GN",
    maxHubs: 10,
    maxConnections: 2,
    modes: ALL_SEARCH_MODES,
  });
  // "Add a stop" chain beyond form.to/form.date — B→C, C→D, etc. Empty means
  // this is an ordinary single-leg search — which, downstream, is just a
  // 1-leg trip, not a fundamentally different kind of result.
  const [extraStops, setExtraStops] = useState<StopEntry[]>([]);

  // SearchForm still takes a `filters`/`onFiltersChange` pair (used inside
  // the search bar itself, independent of the per-leg filters each
  // MultiLegResults tab manages on its own once results exist) — kept here
  // purely to satisfy that prop, not read anywhere else in this file.
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tripData, setTripData] = useState<MultiSearchResponse | null>(null);
  const [tripVersion, setTripVersion] = useState(0);
  const [initialTransport, setInitialTransport] = useState<
    TransportFilter | undefined
  >(undefined);
  const [progressState, setProgressState] = useState<{
    step: number;
    liveDetail?: string;
    hubs?: string[];
  }>({
    step: 0,
  });
  const searchParams = useSearchParams();
  const activeSearchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      activeSearchAbortRef.current?.abort();
    };
  }, []);

  // Single-leg search — streams realtime progress from /api/search/stream,
  // falling back seamlessly to standard /api/search if streaming is unavailable.
  async function doSearch(
    effective: SearchFormValues,
    targetPage = 1,
    transportOverride?: TransportFilter,
  ) {
    if (activeSearchAbortRef.current) {
      activeSearchAbortRef.current.abort();
    }
    const abortController = new AbortController();
    activeSearchAbortRef.current = abortController;

    setLoading(true);
    setTripData(null);
    setError(null);
    setProgressState({
      step: 0,
      liveDetail: `Searching direct routes between ${effective.from.toUpperCase()} and ${effective.to.toUpperCase()}...`,
    });

    const activeTransport = transportOverride ?? initialTransport;

    const params = new URLSearchParams({
      from: effective.from,
      to: effective.to,
      date: effective.date,
      class: effective.travelClass,
      quota: effective.quota,
      maxHubs: String(effective.maxHubs),
      maxConnections: String(effective.maxConnections),
      page: String(targetPage),
      pageSize: String(PAGE_SIZE),
      modes: effective.modes.join(","),
    });

    if (activeTransport) {
      params.set("transport", activeTransport);
    }

    const deadline = setTimeout(
      () =>
        abortController.abort(
          new DOMException("Search timed out", "TimeoutError"),
        ),
      90000,
    );
    try {
      const result = await plannedJourney(
        {
          from: effective.from,
          to: effective.to,
          date: effective.date,
          travelClass: effective.travelClass,
          quota: effective.quota,
          maxHubs: effective.maxHubs,
          maxConnections: effective.maxConnections,
          page: targetPage,
          pageSize: PAGE_SIZE,
          modes: effective.modes,
          transport: activeTransport,
          door: effective.door,
        },
        abortController.signal,
        (step, detail) => {
          if (!abortController.signal.aborted)
            setProgressState({ step, liveDetail: detail });
        },
      );
      if (
        abortController.signal.aborted ||
        activeSearchAbortRef.current !== abortController
      )
        return;
      if (!result)
        throw new Error("Search returned no response. Please try again.");
      setTripData({
        legs: [
          { from: effective.from, to: effective.to, date: effective.date },
        ],
        results: [result],
      });
      setTripVersion((v) => v + 1);
    } catch (err: unknown) {
      if (activeSearchAbortRef.current !== abortController) return;
      if (
        abortController.signal.aborted &&
        abortController.signal.reason?.name !== "TimeoutError"
      )
        return;
      setError(
        abortController.signal.reason?.name === "TimeoutError"
          ? "Search took too long. Please try fewer connections or retry."
          : err instanceof Error
            ? err.message
            : "Search failed. Please try again.",
      );
    } finally {
      clearTimeout(deadline);
      if (activeSearchAbortRef.current === abortController) setLoading(false);
    }
  }

  // Multi-city: A→B on date1, B→C on date2, ... — every leg is a person-
  // chosen stop, not an auto-discovered hub, so it goes to /api/search/multi
  // which just runs the same single-leg pipeline once per leg in parallel.
  async function doMultiSearch(
    legs: TripLeg[],
    transportOverride?: TransportFilter,
  ) {
    if (activeSearchAbortRef.current) {
      activeSearchAbortRef.current.abort();
    }
    const abortController = new AbortController();
    activeSearchAbortRef.current = abortController;

    setLoading(true);
    setError(null);
    try {
      const activeTransport = transportOverride ?? initialTransport;
      const params = new URLSearchParams({
        legs: JSON.stringify(legs),
        class: form.travelClass,
        quota: form.quota,
        maxHubs: String(form.maxHubs),
        maxConnections: String(form.maxConnections),
        pageSize: String(PAGE_SIZE),
        modes: form.modes.join(","),
      });
      if (activeTransport) {
        params.set("transport", activeTransport);
      }
      await fetch("/api/v1/session", { signal: abortController.signal });
      const results = await Promise.all(
        legs.map((leg, i) =>
          plannedJourney(
            {
              ...leg,
              travelClass: form.travelClass,
              quota: form.quota,
              maxHubs: form.maxHubs,
              maxConnections: form.maxConnections,
              page: 1,
              pageSize: PAGE_SIZE,
              modes: form.modes,
              transport: activeTransport,
              door: form.door
                ? {
                    ...form.door,
                    includeFirstMile: i === 0,
                    includeLastMile: i === legs.length - 1,
                  }
                : undefined,
            },
            abortController.signal,
          ),
        ),
      );
      const json: MultiSearchResponse = { legs, results };
      if (abortController.signal.aborted) return;
      setTripData(json);
      setTripVersion((v) => v + 1);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      if (!abortController.signal.aborted) {
        setLoading(false);
      }
    }
  }

  // Picks up from/to/date/class/quota (single) or mode=multi&legs=... from
  // the URL on first mount and, if enough is present, runs the search
  // immediately — so landing on /journey-planner?from=NDLS&to=BCT&date=...
  // (or ?mode=multi&legs=[...]) from the hero search or any
  // JourneySearchButton shows results without an extra click.
  useEffect(() => {
    const VALID_TRANSPORTS: TransportFilter[] = [
      "train",
      "bus",
      "flight",
      "mixed",
    ];

    const mode = searchParams.get("mode");
    const legsRaw = searchParams.get("legs");

    if (mode === "multi" && legsRaw) {
      try {
        const parsed = JSON.parse(legsRaw) as TripLeg[];
        if (
          Array.isArray(parsed) &&
          parsed.length >= 2 &&
          parsed.every((l) => l.from && l.to && l.date)
        ) {
          const cls = searchParams.get("class");
          const quota = searchParams.get("quota");
          const transportRaw = searchParams.get("transport");
          const transport: TransportFilter | null =
            transportRaw &&
            VALID_TRANSPORTS.includes(
              transportRaw.toLowerCase() as TransportFilter,
            )
              ? (transportRaw.toLowerCase() as TransportFilter)
              : null;

          if (cls || quota || transport) {
            setForm((f) => ({
              ...f,
              ...(cls ? { travelClass: cls.toUpperCase() } : {}),
              ...(quota ? { quota: quota.toUpperCase() } : {}),
              ...(transport === "train" ? { modes: ["train"] } : {}),
            }));
          }
          if (transport) setInitialTransport(transport);
          setExtraStops(
            parsed
              .slice(1)
              .map((l, i) => ({ id: `url-${i}`, to: l.to, date: l.date })),
          );
          doMultiSearch(parsed, transport ?? undefined);
          return;
        }
      } catch {
        /* fall through to single-search parsing below */
      }
    }

    const from = searchParams.get("from");
    const to = searchParams.get("to");
    const date = searchParams.get("date");
    const cls = searchParams.get("class");
    const quota = searchParams.get("quota");
    const modesRaw = searchParams.get("modes");
    const transportRaw = searchParams.get("transport");

    const transport: TransportFilter | null =
      transportRaw &&
      VALID_TRANSPORTS.includes(transportRaw.toLowerCase() as TransportFilter)
        ? (transportRaw.toLowerCase() as TransportFilter)
        : null;

    let modes = modesRaw
      ? modesRaw
          .split(",")
          .map((m) => m.trim().toLowerCase())
          .filter(
            (m): m is SearchFormValues["modes"][number] =>
              m === "train" || m === "bus" || m === "flight",
          )
      : null;

    // When transport is explicitly set and modes wasn't overridden, align search modes
    if (!modes && transport) {
      if (transport === "train") modes = ["train"];
      else if (transport === "bus") modes = ["bus"];
      else if (transport === "flight") modes = ["flight"];
    }

    if (!from && !to && !date && !cls && !quota && !modes && !transport) return;

    const effective: SearchFormValues = {
      ...form,
      ...(from ? { from: from.toUpperCase() } : {}),
      ...(to ? { to: to.toUpperCase() } : {}),
      ...(date ? { date } : {}),
      ...(cls ? { travelClass: cls.toUpperCase() } : {}),
      ...(quota ? { quota: quota.toUpperCase() } : {}),
      ...(modes && modes.length > 0 ? { modes } : {}),
    };
    setForm(effective);
    if (transport) setInitialTransport(transport);

    if (effective.from && effective.to && effective.date) {
      doSearch(effective, 1, transport ?? undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <main className="wayvaya-planner mx-auto max-w-[1440px] px-4 pb-24 pt-8 sm:px-8 lg:px-10">
      <header className="wayvaya-planner-intro mb-8 grid items-center gap-6 lg:grid-cols-[1fr_auto]">
        <div>
          <p className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.2em] text-violet">
            <span className="h-1.5 w-1.5 rounded-full bg-violet" />
            The whole way, together
          </p>
          <h1 className="max-w-3xl text-3xl font-semibold leading-tight tracking-tight text-slate-950 sm:text-5xl">
            Every connection.
            <br className="hidden sm:block" /> One complete journey.
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-6 text-slate-600">
            From your front door to your final stop. Find trains and local
            connections, understand every change, and keep your next step close.
          </p>
        </div>
        <div className="hidden items-center gap-3 rounded-2xl border border-violet-100 bg-white/80 p-5 lg:flex">
          <span className="rounded-full bg-violet-50 p-3 text-violet">
            <MapPin size={20} />
          </span>
          <span className="h-px w-8 bg-violet-200" />
          <span className="rounded-full bg-violet p-3 text-white">
            <Route size={20} />
          </span>
          <span className="h-px w-8 bg-violet-200" />
          <span className="rounded-full bg-emerald-50 p-3 text-emerald-700">
            <ShieldCheck size={20} />
          </span>
        </div>
      </header>
      <ActiveTrips />
      <SearchForm
        values={form}
        onChange={setForm}
        filters={filters}
        onFiltersChange={setFilters}
        extraStops={extraStops}
        onExtraStopsChange={setExtraStops}
        onSubmit={() => doSearch(form, 1)}
        onSubmitMulti={(legs) => doMultiSearch(legs)}
        loading={loading}
      />

      {error && (
        <div className="mb-5 rounded-lg border border-signal-red/30 border-l-4 border-l-signal-red bg-signal-red-soft/60 px-5 py-4">
          <div className="font-display text-[15px] font-semibold text-ink">
            That search hit a snag — no worries, it&rsquo;s not you.
          </div>
          <div className="mt-1 text-[13px] leading-relaxed text-ink-muted">
            {error}
          </div>
        </div>
      )}

      {loading && !tripData && !error && (
        <SearchProgressLoader
          from={form.from}
          to={form.to}
          currentStep={progressState.step}
          liveDetail={progressState.liveDetail}
          hubs={progressState.hubs}
        />
      )}

      {tripData && !error && (
        <MultiLegResults
          key={tripVersion}
          initial={tripData}
          maxHubs={form.maxHubs}
          maxConnections={form.maxConnections}
          pageSize={PAGE_SIZE}
          initialTransport={initialTransport}
          doorPreferences={form.door}
        />
      )}
      <div className="mt-8">
        <CoveragePanel />
      </div>
      <p className="mt-6 text-xs leading-5 text-slate-600">
        Schedules, availability and guidance have different sources and update
        times. Check each journey’s coverage and confirm service details with
        the operator before travelling.
      </p>
    </main>
  );
}
