"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import SearchForm, {
  ALL_SEARCH_MODES,
  SearchFormValues,
} from "../components/SearchForm";
import { StopEntry } from "../components/JourneyStopsForm";
import NarrativeBanner from "../components/NarrativeBanner";
import SearchProgressLoader from "../components/SearchProgressLoader";
import MultiLegResults from "../components/MultiLegResults";
import {
  DEFAULT_FILTERS,
  FilterState,
  TransportFilter,
} from "../components/filters";
import { SearchResponse, MultiSearchResponse, TripLeg } from "../types";
import { todayIso } from "@/lib/date";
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

    try {
      let receivedComplete = false;

      // Try streaming endpoint for realtime status updates
      try {
        const res = await fetch(`/api/search/stream?${params}`, {
          signal: abortController.signal,
        });
        if (res.ok && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            if (abortController.signal.aborted) return;
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const parts = buffer.split("\n\n");
            buffer = parts.pop() ?? "";

            for (const part of parts) {
              if (abortController.signal.aborted) return;
              const line = part.trim();
              if (line.startsWith("data:")) {
                try {
                  const data = JSON.parse(line.slice(5).trim());
                  if (data.error) {
                    throw new Error(data.error);
                  }
                  if (data.complete && data.result) {
                    receivedComplete = true;
                    setProgressState({
                      step: 4,
                      liveDetail: "Finalizing and ranking best combinations...",
                    });
                    // Brief fluid pause so user perceives the completed state
                    await new Promise((r) => setTimeout(r, 350));
                    if (abortController.signal.aborted) return;
                    setTripData({
                      legs: [
                        {
                          from: effective.from,
                          to: effective.to,
                          date: effective.date,
                        },
                      ],
                      results: [data.result],
                    });
                    setTripVersion((v) => v + 1);
                    setLoading(false);
                    return;
                  } else if (typeof data.step === "number") {
                    setProgressState({
                      step: data.step,
                      liveDetail: data.detail,
                      hubs: data.hubs,
                    });
                  }
                } catch {
                  // ignore malformed JSON chunk
                }
              }
            }
          }
        }
      } catch (streamErr) {
        if (abortController.signal.aborted) return;
        console.warn(
          "Streaming search failed, falling back to standard API:",
          streamErr,
        );
      }

      if (abortController.signal.aborted) return;

      if (!receivedComplete) {
        const fallbackRes = await fetch(`/api/search?${params}`, {
          signal: abortController.signal,
        });
        const json: SearchResponse = await fallbackRes.json();
        if (abortController.signal.aborted) return;
        if (!fallbackRes.ok)
          throw new Error(
            json.error || `Request failed (${fallbackRes.status})`,
          );
        setTripData({
          legs: [
            { from: effective.from, to: effective.to, date: effective.date },
          ],
          results: [json],
        });
        setTripVersion((v) => v + 1);
        setLoading(false);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setError(err instanceof Error ? err.message : "Unknown error");
      setLoading(false);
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
      const res = await fetch(`/api/search/multi?${params}`, {
        signal: abortController.signal,
      });
      const json: MultiSearchResponse = await res.json();
      if (abortController.signal.aborted) return;
      if (!res.ok)
        throw new Error(json.error || `Request failed (${res.status})`);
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
    <main className="mx-auto md:mx-10 px-5 pb-24 pt-10 sm:px-6">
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
      <p className="mt-10 border-t border-border pt-5 text-[12px] leading-relaxed text-ink-dim">
        Direct trains and junction-connection routes are always searched
        together — never one only after the other looks thin. Seat availability
        and fare come live from s.erail.in. Bus and flight results will slot in
        as additional modes above once wired up, alongside the same train
        alternatives shown here.
      </p>
    </main>
  );
}
