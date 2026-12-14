"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { todayIso } from "@/lib/date";
import { dateAtOffset } from "@/lib/journey/service-date";
import { ArrowRight, MapPin, ChevronDown, Pencil } from "lucide-react";
import { getStationCityName } from "@/lib/geo";
import { formatDatePretty } from "@/lib/date";
import type { StopEntry } from "./JourneyStopsForm";
import JourneyStopsForm from "./JourneyStopsForm";
import type { Mode, TripLeg } from "../types";
import { FilterState } from "./filters";
import DoorPointInput from "./DoorPointInput";
import type { DoorPreferences } from "@/lib/door-to-door/types";

export interface SearchFormValues {
  door?: DoorPreferences;
  from: string;
  to: string;
  date: string;
  travelClass: string;
  quota: string;
  maxHubs: number;
  maxConnections: 1 | 2 | 3;
  modes: Mode[];
}

export const ALL_SEARCH_MODES: Mode[] = ["train", "bus"];

interface Props {
  values: SearchFormValues;
  onChange: (values: SearchFormValues) => void;

  filters: FilterState;
  onFiltersChange: (filters: FilterState) => void;

  extraStops: StopEntry[];
  onExtraStopsChange: (stops: StopEntry[]) => void;
  onSubmit: () => void;
  onSubmitMulti: (legs: TripLeg[]) => void;
  loading: boolean;
  hasResults?: boolean;
}
export default function SearchForm({
  values,
  onChange,
  extraStops,
  onExtraStopsChange,
  onSubmit,
  onSubmitMulti,
  loading,
  hasResults = false,
}: Props) {
  // We manage the entire route state through JourneyStopsForm. This local
  // copy IS the source of truth for what's in the From/To boxes — it
  // mirrors `values.from`/`values.to` directly (whatever they hold: text
  // being typed, or a settled id), never something re-derived from a
  // place-resolution fetch. Resolving on every keystroke and feeding that
  // back into this state was the bug: typing a letter re-resolved the
  // (partial, usually wrong) text, and the moment that fetch returned it
  // stomped whatever the user had typed since — see lastSentRef below.
  const [editing, setEditing] = useState(false);
  const [doorExpanded, setDoorExpanded] = useState(
    !!(values.door?.origin || values.door?.destination),
  );
  const [origin, setOrigin] = useState(values.from);
  const [stops, setStops] = useState<StopEntry[]>(() => [
    { id: "base", to: values.to, date: values.date },
    ...extraStops.map((s) => ({ ...s })), // preserve ids
  ]);

  // Tracks the last from/to WE sent up via onChange, so the sync effect
  // below can tell "the parent just echoed back what I typed" apart from
  // a genuine external change (URL params, a saved search loading, etc).
  const lastSentRef = useRef({
    from: values.from,
    to: values.to,
    date: values.date,
  });

  useEffect(() => {
    const externalFrom = values.from !== lastSentRef.current.from;
    const externalTo = values.to !== lastSentRef.current.to;
    const externalDate = values.date !== lastSentRef.current.date;
    if (!externalFrom && !externalTo && !externalDate) return; // our own change echoing back — ignore
    lastSentRef.current = {
      from: values.from,
      to: values.to,
      date: values.date,
    };
    setOrigin(values.from);
    setStops([
      { id: "base", to: values.to, date: values.date },
      ...extraStops.map((s) => ({ ...s })),
    ]);
  }, [values.from, values.to, values.date, extraStops]);

  // Whenever the route changes inside JourneyStopsForm, update the parent.
  const handleOriginChange = (newOrigin: string) => {
    setOrigin(newOrigin);
    lastSentRef.current = { ...lastSentRef.current, from: newOrigin };
    onChange({
      ...values,
      from: newOrigin,
    });
  };

  const handleStopsChange = (newStops: StopEntry[]) => {
    setStops(newStops);
    // The first stop holds the main destination and date.
    const first = newStops[0];
    const rest = newStops.slice(1);
    lastSentRef.current = {
      ...lastSentRef.current,
      to: first.to,
      date: first.date,
    };
    onChange({
      ...values,
      to: first.to,
      date: first.date,
    });
    // Notify parent about extra stops separately if needed.
    onExtraStopsChange(rest);
  };

  /**
   * Atomic swap: origin and stops[0].to both change together in ONE
   * onChange call. Doing this as two separate calls (the old
   * handleOriginChange + handleStopsChange pair) meant both computed their
   * patch from the *same* stale `values` snapshot — the second call's
   * `{...values, to: newTo}` still had the pre-swap `from`, so it silently
   * clobbered the first call's `from` update. Net effect: swapping
   * PUNE→ADI produced PUNE→PUNE instead of ADI→PUNE. Passing this down as
   * `onSwapFirstLeg` short-circuits JourneyStopsForm's default two-call
   * swap and fixes that.
   */
  const handleSwapFirstLeg = (newOrigin: string, newTo: string) => {
    setOrigin(newOrigin);
    setStops((prev) => {
      const next = [...prev];
      next[0] = { ...next[0], to: newTo };
      return next;
    });
    lastSentRef.current = { from: newOrigin, to: newTo, date: values.date };
    onChange({
      ...values,
      from: newOrigin,
      to: newTo,
    });
  };

  // Build legs for validation and multi‑submit.
  const legs: TripLeg[] = useMemo(() => {
    const chain = [origin, ...stops.map((s) => s.to)];
    return stops.map((s, i) => ({
      from: chain[i],
      to: chain[i + 1],
      date: s.date,
    }));
  }, [origin, stops]);

  const multi = stops.length > 1;
  const invalid = legs.some(
    (l) => !l.from || !l.to || !l.date || l.from === l.to,
  );

  // Submit handler.
  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (invalid) return;
    setEditing(false);
    if (multi) onSubmitMulti(legs);
    else onSubmit();
  }

  // Styling for JourneyStopsForm – matches the landing page.
  const glassLabel =
    "font-sans text-[10.5px] uppercase tracking-wide text-ink/45 sm:text-[11px]";
  const glassInput =
    "w-full bg-transparent p-0 font-display font-semibold text-[15px] text-ink outline-none placeholder:text-ink/35 placeholder:font-normal sm:text-[16px]";
  const glassCaption =
    "font-sans text-[11.5px] leading-none text-ink/45 truncate sm:text-[12px]";

  // The search button to be rendered inside JourneyStopsForm (inline on desktop, full‑width on mobile).
  const searchButton = (
    <button
      type="submit"
      disabled={loading || invalid}
      className="flex h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-violet to-violet-dark px-5 font-display text-sm font-semibold text-white shadow-sm shadow-violet-soft transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:hover:scale-100 sm:flex-none"
    >
      {loading ? (
        <>
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
          Planning journey…
        </>
      ) : multi ? (
        `Find my ${legs.length}-stop trip`
      ) : (
        <>
          Find a Way
          <ArrowRight size={15} />
        </>
      )}
    </button>
  );

  if (hasResults && !editing)
    return (
      <button
        type="button"
        className="wv-search-recap"
        disabled={loading}
        onClick={() => setEditing(true)}
        aria-label="Edit search"
      >
        <span className="wv-recap-route">
          <span>
            <small>FROM</small>
            <strong>{getStationCityName(values.from)}</strong>
          </span>
          <ArrowRight size={16} />
          <span>
            <small>TO</small>
            <strong>
              {getStationCityName(extraStops.at(-1)?.to || values.to)}
            </strong>
          </span>
        </span>
        <span className="wv-recap-date">
          {formatDatePretty(values.date)}
          <small>
            {extraStops.length
              ? `${extraStops.length} added stop${extraStops.length === 1 ? "" : "s"}`
              : values.door?.origin || values.door?.destination
                ? "Door-to-door directions added"
                : "City-to-city search"}
          </small>
        </span>
        <span className="wv-recap-edit">
          <Pencil size={13} />
          Edit search
        </span>
      </button>
    );
  return (
    <form
      onSubmit={handleSubmit}
      className="wayvaya-search wv-search-form mb-6 overflow-visible rounded-2xl border border-slate-200 bg-white"
    >
      {/* The route input – now using the full JourneyStopsForm */}
      <div className="px-4 py-4 sm:px-5">
        <JourneyStopsForm
          compact
          idPrefix="search"
          origin={origin}
          onOriginChange={handleOriginChange}
          stops={stops}
          onStopsChange={handleStopsChange}
          onSwapFirstLeg={handleSwapFirstLeg}
          labelClassName={glassLabel}
          inputClassName={glassInput}
          captionClassName={glassCaption}
          searchButton={searchButton}
        />
        {!multi && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>Leaving soon?</span>
            {[
              { label: "Today", offset: 0 },
              { label: "Tomorrow", offset: 1 },
            ].map(({ label, offset }) => (
              <button
                key={label}
                type="button"
                disabled={loading}
                aria-pressed={values.date === dateAtOffset(todayIso(), offset)}
                onClick={() =>
                  handleStopsChange([
                    { ...stops[0], date: dateAtOffset(todayIso(), offset) },
                  ])
                }
                className="min-h-9 rounded-lg border border-slate-200 px-3 font-semibold text-violet aria-pressed:border-violet aria-pressed:bg-violet-50 disabled:opacity-50"
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className="wv-door-toggle"
              aria-expanded={doorExpanded}
              aria-controls="door-preferences"
              onClick={() => setDoorExpanded(!doorExpanded)}
            >
              <MapPin size={13} />
              {values.door?.origin || values.door?.destination
                ? "Door-to-door directions"
                : "Add doorstep directions"}
              <ChevronDown size={12} />
            </button>
          </div>
        )}
        {invalid && (
          <p className="mt-2 font-sans text-[11px] text-signal-red">
            {multi
              ? "Check every stop has a station and a date, and no two stations in a row match."
              : "Pick two different stations to search."}
          </p>
        )}
      </div>
      {doorExpanded && (
        <div
          id="door-preferences"
          className="wv-door-preferences border-t border-slate-200 px-4 py-4 sm:px-5"
        >
          <h2 className="text-sm font-semibold text-slate-950">
            Plan from your door to your destination
          </h2>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Choose precise places so local access can influence your route. Your
            addresses stay out of shared links.
          </p>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <DoorPointInput
              label="Start at your door / landmark"
              currentLocation
              disabled={loading}
              value={values.door?.origin}
              onChange={(origin) =>
                onChange({
                  ...values,
                  door: { boardingBufferMin: 30, ...values.door, origin },
                })
              }
            />
            <DoorPointInput
              label="End at your exact destination"
              disabled={loading}
              value={values.door?.destination}
              onChange={(destination) =>
                onChange({
                  ...values,
                  door: { boardingBufferMin: 30, ...values.door, destination },
                })
              }
            />
          </div>
          <details className="wv-travel-preferences">
            <summary>Walking, boarding & accessibility preferences</summary>
            <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-700">
              Allow before each boarding
              <select
                aria-label="Boarding allowance"
                disabled={loading}
                value={values.door?.boardingBufferMin ?? 30}
                onChange={(e) =>
                  onChange({
                    ...values,
                    door: {
                      ...values.door,
                      boardingBufferMin: Number(e.target.value),
                    },
                  })
                }
                className="rounded-lg border border-slate-300 bg-white px-2 py-1"
              >
                {[15, 30, 45, 60, 90, 120].map((min) => (
                  <option key={min} value={min}>
                    {min} minutes
                  </option>
                ))}
              </select>
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label>
                Leave home after{" "}
                <input
                  aria-label="Earliest departure from home"
                  type="time"
                  value={values.door?.departureTime || ""}
                  onChange={(e) =>
                    onChange({
                      ...values,
                      door: {
                        boardingBufferMin: 30,
                        ...values.door,
                        departureTime: e.target.value || undefined,
                      },
                    })
                  }
                  className="ml-2 rounded-lg border border-slate-300 bg-white p-2"
                />
              </label>
              <label>
                Maximum walking{" "}
                <select
                  aria-label="Maximum total walking per local connection"
                  value={values.door?.maxWalkM || 1400}
                  onChange={(e) =>
                    onChange({
                      ...values,
                      door: {
                        boardingBufferMin: 30,
                        ...values.door,
                        maxWalkM: Number(e.target.value),
                      },
                    })
                  }
                  className="ml-2 rounded-lg border border-slate-300 bg-white p-2"
                >
                  {[500, 1000, 1400, 2000, 3000].map((m) => (
                    <option key={m} value={m}>
                      {m} m
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={values.door?.wheelchair || false}
                  onChange={(e) =>
                    onChange({
                      ...values,
                      door: {
                        boardingBufferMin: 30,
                        ...values.door,
                        wheelchair: e.target.checked,
                      },
                    })
                  }
                />
                Wheelchair accessible
              </label>
            </div>
          </details>
          <p className="mt-2 text-[11px] text-slate-500">
            Address search uses OpenStreetMap-derived data. Local schedules and
            street routing depend on regional coverage; live predictions are
            labelled separately.
          </p>
        </div>
      )}
    </form>
  );
}
