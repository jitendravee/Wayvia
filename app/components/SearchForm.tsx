"use client";

import { useMemo, useState } from "react";
import { todayIso, formatDatePretty } from "@/lib/date";
import { dateAtOffset } from "@/lib/journey/service-date";
import {
  ArrowRight,
  ArrowRightLeft,
  CalendarDays,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { getStationCityName } from "@/lib/geo";
import type { StopEntry } from "./JourneyStopsForm";
import type { Mode, TripLeg } from "../types";
import { FilterState } from "./filters";
import type { DoorPreferences } from "@/lib/door-to-door/types";
import {
  buildSearchLegs,
  type JourneyEndpoint,
} from "@/lib/journey/search-endpoints";
import JourneyPlaceInput from "./JourneyPlaceInput";
import StationInput from "./StationInput";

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
  const [editing, setEditing] = useState(false);
  const [options, setOptions] = useState(false);
  const [unconfirmedVia, setUnconfirmedVia] = useState<Record<string, boolean>>(
    {},
  );
  const legs = useMemo(
    () => buildSearchLegs(values.from, values.to, values.date, extraStops),
    [values.from, values.to, values.date, extraStops],
  );
  const invalid =
    legs.some(
      (leg, i) =>
        !leg.from ||
        !leg.to ||
        !leg.date ||
        leg.from.toLowerCase() === leg.to.toLowerCase() ||
        leg.date < todayIso() ||
        (i > 0 && leg.date < legs[i - 1].date),
    ) || extraStops.some((s) => unconfirmedVia[s.id]);

  function endpoint(side: "from" | "to", place?: JourneyEndpoint) {
    onChange({
      ...values,
      [side]: place?.routeQuery || "",
      door: {
        boardingBufferMin: 30,
        ...values.door,
        [side === "from" ? "origin" : "destination"]: place?.point,
      },
    });
  }
  function preference(patch: Partial<DoorPreferences>) {
    onChange({
      ...values,
      door: { boardingBufferMin: 30, ...values.door, ...patch },
    });
  }
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (invalid || loading) return;
    setEditing(false);
    if (extraStops.length) onSubmitMulti(legs);
    else onSubmit();
  }
  const fromLabel =
    values.door?.origin?.label || getStationCityName(values.from);
  const toLabel =
    values.door?.destination?.label || getStationCityName(values.to);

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
            <strong title={fromLabel}>{fromLabel.split(",")[0]}</strong>
          </span>
          <ArrowRight size={16} />
          <span>
            <small>TO</small>
            <strong title={toLabel}>{toLabel.split(",")[0]}</strong>
          </span>
        </span>
        <span className="wv-recap-date">
          {formatDatePretty(values.date)}
          <small>
            {extraStops.length
              ? extraStops.length + " via stop(s)"
              : values.door?.origin || values.door?.destination
                ? "Door-to-door directions added"
                : "City-to-city search"}
          </small>
        </span>
        <span className="wv-recap-edit">
          <Pencil size={13} /> Edit search
        </span>
      </button>
    );

  return (
    <form
      onSubmit={submit}
      className="wayvaya-search wv-search-form wv-unified-search"
    >
      <div className="wv-search-fields">
        <JourneyPlaceInput
          id="search-0-from"
          label="From"
          value={values.from}
          point={values.door?.origin}
          currentLocation
          disabled={loading}
          onChange={(place) => endpoint("from", place)}
        />
        <button
          type="button"
          className="wv-swap-places"
          aria-label="Swap origin and destination"
          disabled={loading}
          onClick={() =>
            onChange({
              ...values,
              from: values.to,
              to: values.from,
              door: {
                boardingBufferMin: 30,
                ...values.door,
                origin: values.door?.destination,
                destination: values.door?.origin,
              },
            })
          }
        >
          <ArrowRightLeft size={16} />
        </button>
        <JourneyPlaceInput
          id="search-0-to"
          label="To"
          value={values.to}
          point={values.door?.destination}
          disabled={loading}
          onChange={(place) => endpoint("to", place)}
        />
        <div className="wv-search-date">
          <label htmlFor="search-0-date">Departure</label>
          <div>
            <CalendarDays size={17} aria-hidden="true" />
            <input
              id="search-0-date"
              type="date"
              min={todayIso()}
              value={values.date}
              required
              disabled={loading}
              onChange={(e) => onChange({ ...values, date: e.target.value })}
            />
          </div>
          <span>Intercity departure date</span>
        </div>
        <button
          type="submit"
          className="wv-find-journey"
          disabled={loading || invalid}
        >
          <Search size={17} />
          {loading ? "Planning…" : "Search journeys"}
        </button>
      </div>
      <div className="wv-search-bottom">
        <span className="wv-search-hint">
          One place each. We’ll connect the journey.
        </span>
        <div className="wv-search-shortcuts">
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
                onChange({ ...values, date: dateAtOffset(todayIso(), offset) })
              }
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-expanded={options}
            aria-controls="search-options"
            onClick={() => setOptions(!options)}
          >
            <SlidersHorizontal size={13} /> Options
            {extraStops.length ? " · " + extraStops.length + " stop(s)" : ""}
          </button>
        </div>
      </div>
      {options && (
        <fieldset
          id="search-options"
          className="wv-search-options"
          disabled={loading}
          aria-label="Search options"
        >
          <div className="wv-via-heading">
            <strong>
              Via cities <small>Optional</small>
            </strong>
            {extraStops.length < 2 && (
              <button
                type="button"
                disabled={loading}
                onClick={() =>
                  onExtraStopsChange([
                    ...extraStops,
                    {
                      id: crypto.randomUUID(),
                      to: "",
                      date: extraStops.at(-1)?.date || values.date,
                    },
                  ])
                }
              >
                <Plus size={14} /> Add a stop
              </button>
            )}
          </div>
          {extraStops.map((stop, i) => (
            <div className="wv-via-stop" key={stop.id}>
              <StationInput
                id={"search-via-" + stop.id}
                label={"Via city " + (i + 1)}
                value={stop.to}
                onChange={(to) =>
                  onExtraStopsChange(
                    extraStops.map((s) =>
                      s.id === stop.id ? { ...s, to } : s,
                    ),
                  )
                }
                onConfirmedChange={(confirmed) =>
                  setUnconfirmedVia((prev) =>
                    prev[stop.id] === !confirmed
                      ? prev
                      : { ...prev, [stop.id]: !confirmed },
                  )
                }
                inputClassName="wv-via-input"
                labelClassName="wv-via-label"
              />
              <label>
                Leave this city on
                <input
                  type="date"
                  min={i ? extraStops[i - 1].date : values.date}
                  required
                  value={stop.date}
                  disabled={loading}
                  onChange={(e) =>
                    onExtraStopsChange(
                      extraStops.map((s) =>
                        s.id === stop.id ? { ...s, date: e.target.value } : s,
                      ),
                    )
                  }
                />
              </label>
              <button
                type="button"
                disabled={loading}
                aria-label={"Remove via city " + (i + 1)}
                onClick={() =>
                  onExtraStopsChange(extraStops.filter((s) => s.id !== stop.id))
                }
              >
                <X size={16} />
              </button>
            </div>
          ))}
          <div className="wv-search-preferences">
            <label>
              Boarding buffer
              <select
                aria-label="Boarding allowance"
                disabled={loading}
                value={values.door?.boardingBufferMin ?? 30}
                onChange={(e) =>
                  preference({ boardingBufferMin: Number(e.target.value) })
                }
              >
                {[15, 30, 45, 60, 90, 120].map((min) => (
                  <option key={min} value={min}>
                    {min} minutes
                  </option>
                ))}
              </select>
            </label>
            <label>
              Leave home after
              <input
                aria-label="Earliest departure from home"
                type="time"
                disabled={loading}
                value={values.door?.departureTime || ""}
                onChange={(e) =>
                  preference({ departureTime: e.target.value || undefined })
                }
              />
            </label>
            <label>
              Maximum walking
              <select
                aria-label="Maximum total walking per local connection"
                disabled={loading}
                value={values.door?.maxWalkM ?? 1400}
                onChange={(e) =>
                  preference({ maxWalkM: Number(e.target.value) })
                }
              >
                {[500, 1000, 1400, 2000, 3000].map((m) => (
                  <option key={m} value={m}>
                    {m} m
                  </option>
                ))}
              </select>
            </label>
            <label className="wv-accessibility">
              <input
                type="checkbox"
                disabled={loading}
                checked={values.door?.wheelchair || false}
                onChange={(e) => preference({ wheelchair: e.target.checked })}
              />{" "}
              Wheelchair accessible
            </label>
          </div>
          {extraStops.length > 0 && invalid && (
            <p className="wv-place-status">
              Select each via city and use departure dates in order.
            </p>
          )}
          <p className="wv-search-privacy">
            Precise places stay out of shared links. Local directions depend on
            regional coverage.
          </p>
        </fieldset>
      )}
    </form>
  );
}
