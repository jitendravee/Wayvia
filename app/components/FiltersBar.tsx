"use client";

import { useId, useState } from "react";
import { RotateCcw, TrainFront, BusFront } from "lucide-react";
import {
  DEPARTURE_WINDOW_LABEL,
  QUOTA_OPTIONS,
  TRAVEL_CLASS_OPTIONS,
  resetFilters,
  type FilterState,
  type DepartureWindow,
} from "./filters";
import type { RefineOpts } from "@/lib/journey/filter-state";

/** One responsive panel: the same controls and semantics on phone and desktop. */
export default function FiltersBar({
  filters,
  onChange,
  resultCount,
  travelClass,
  quota,
  maxHubs,
  maxConnections,
  onRefine,
  refining = false,
}: {
  filters: FilterState;
  onChange: (filters: FilterState) => void;
  resultCount: number;
  travelClass: string;
  quota: string;
  maxHubs: number;
  maxConnections: 1 | 2 | 3;
  onRefine: (next: RefineOpts) => void;
  refining?: boolean;
}) {
  const id = useId();
  const rail = filters.transport !== "bus";
  const mixed = filters.transport === "mixed";
  const railOnly = filters.transport === "train";
  const set = <K extends keyof FilterState>(key: K, value: FilterState[K]) =>
    onChange({ ...filters, [key]: value });
  const title = railOnly
    ? "Train filters"
    : mixed
      ? "Train + bus filters"
      : rail
        ? "All transport filters"
        : "Bus filters";
  const connectionOptions = [
    { value: "any", label: "Any allowed" },
    ...(!mixed ? [{ value: "direct", label: "Direct only" }] : []),
    { value: "oneChange", label: "Up to 1 change" },
    { value: "twoChanges", label: "Up to 2 changes" },
    ...(railOnly || filters.transport === "any"
      ? [{ value: "threeChanges", label: "Up to 3 changes · trains" }]
      : []),
  ];
  return (
    <section
      className="wv-filter-panel"
      aria-labelledby={`${id}-heading`}
      aria-busy={refining}
    >
      <header>
        <div>
          <h3 id={`${id}-heading`}>{title}</h3>
          <p>Applies to every matching journey, across all pages.</p>
        </div>
        <button
          type="button"
          disabled={refining}
          onClick={() => onChange(resetFilters(filters.transport))}
        >
          <RotateCcw size={13} /> Reset filters
        </button>
      </header>
      <fieldset disabled={refining} className="wv-filter-grid">
        <legend className="sr-only">Journey preferences</legend>
        <label className="wv-filter-availability">
          <input
            type="checkbox"
            checked={filters.confirmedOnly}
            onChange={(e) => set("confirmedOnly", e.target.checked)}
          />
          <span>
            <strong>Available seats on every service</strong>
            <small>
              {rail
                ? "Exclude RAC, waitlists, unknown seats and infeasible connections."
                : "Exclude sold-out services, unknown seats and infeasible connections."}
            </small>
          </span>
        </label>
        <label className="wv-filter-field">
          <span>Changes between services</span>
          <select
            value={filters.connections}
            onChange={(e) =>
              set("connections", e.target.value as FilterState["connections"])
            }
          >
            {connectionOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <small>
            {mixed
              ? "Includes both train and bus. At least one change is required."
              : rail
                ? "Same-train ticket splits do not count as a change."
                : "Changes between intercity buses; up to two changes are supported."}
          </small>
        </label>
        {(["departure", "arrival"] as const).map((key) => (
          <label className="wv-filter-field" key={key}>
            <span>Intercity {key} · IST</span>
            <select
              value={filters[key]}
              onChange={(e) => set(key, e.target.value as DepartureWindow)}
            >
              {Object.entries(DEPARTURE_WINDOW_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <small>
              {key === "departure"
                ? "First intercity service, after local access."
                : "Last intercity service, before the final local leg."}
            </small>
          </label>
        ))}
        <LimitField
          key={`fare-${filters.maxFare}`}
          label="Maximum intercity fare · ₹"
          value={filters.maxFare}
          onCommit={(value) => set("maxFare", value)}
          presets={[1500, 2500, 5000]}
          help="Local costs excluded. Unknown fares are excluded when a limit is set."
        />
        <LimitField
          key={`duration-${filters.maxDuration}`}
          label="Maximum intercity duration · hours"
          value={filters.maxDuration === null ? null : filters.maxDuration / 60}
          onCommit={(value) =>
            set("maxDuration", value === null ? null : Math.round(value * 60))
          }
          presets={[6, 12, 24]}
          help="Includes time between services. Local access and final connections are extra."
        />
      </fieldset>
      {rail ? (
        <fieldset disabled={refining} className="wv-rail-filters">
          <legend>
            <TrainFront size={15} /> Train preferences{" "}
            {railOnly ? "" : "· train segments only"}
          </legend>
          <p>
            {railOnly
              ? "Rechecks train fares and seats for this class and quota."
              : "These settings affect train seats and fares. Bus segments keep their operator’s seating and fare."}
          </p>
          <div
            role="group"
            aria-label="Train class"
            className="wv-filter-chips"
          >
            {TRAVEL_CLASS_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                title={option.label}
                aria-label={option.label}
                aria-pressed={travelClass === option.value}
                onClick={() => onRefine({ travelClass: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div
            role="group"
            aria-label="Train quota"
            className="wv-filter-chips"
          >
            {QUOTA_OPTIONS.map((option) => (
              <button
                type="button"
                key={option.value}
                aria-pressed={quota === option.value}
                onClick={() => onRefine({ quota: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
          {railOnly && (
            <details className="wv-filter-coverage">
              <summary>Train search coverage</summary>
              <div className="wv-filter-grid">
                <label className="wv-filter-field">
                  <span>Search connections up to</span>
                  <select
                    value={maxConnections}
                    onChange={(e) =>
                      onRefine({
                        maxConnections: Number(e.target.value) as 1 | 2 | 3,
                      })
                    }
                  >
                    <option value={1}>1 change</option>
                    <option value={2}>2 changes</option>
                    <option value={3}>3 changes</option>
                  </select>
                </label>
                <LimitField
                  key={`hubs-${maxHubs}`}
                  label="Rail junctions to explore"
                  value={maxHubs}
                  onCommit={(value) =>
                    onRefine({
                      maxHubs: Math.max(
                        1,
                        Math.min(100, Math.round(value ?? 10)),
                      ),
                    })
                  }
                  help="More junctions can find alternatives but take longer."
                />
              </div>
            </details>
          )}
        </fieldset>
      ) : (
        <p className="wv-filter-mode-note">
          <BusFront size={16} /> Bus fares and seats come from each service’s
          operator. Boarding options are in journey details. Your train class
          and quota are remembered for when you switch back.
        </p>
      )}
      <footer aria-live="polite">
        {refining
          ? "Updating routes and checking seats…"
          : `${resultCount.toLocaleString("en-IN")} matching journeys`}{" "}
        · Available seats stay first in every sort.
      </footer>
    </section>
  );
}

function LimitField({
  label,
  value,
  onCommit,
  help,
  presets = [],
}: {
  label: string;
  value: number | null;
  onCommit: (value: number | null) => void;
  help: string;
  presets?: number[];
}) {
  const [draft, setDraft] = useState(value?.toString() ?? "");
  const commit = () => {
    const parsed = draft.trim() === "" ? null : Number(draft);
    if (parsed === value) return;
    if (parsed === null || (Number.isFinite(parsed) && parsed > 0))
      onCommit(parsed);
    else setDraft(value?.toString() ?? "");
  };
  return (
    <div className="wv-filter-field">
      <label>
        <span>{label}</span>
        <input
          type="number"
          min="0.1"
          step="any"
          inputMode="decimal"
          placeholder="No limit"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </label>
      {!!presets.length && (
        <div className="wv-filter-chips">
          {presets.map((preset) => (
            <button
              type="button"
              key={preset}
              aria-pressed={value === preset}
              onClick={() => onCommit(preset)}
            >
              {preset.toLocaleString("en-IN")}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={value === null}
            onClick={() => onCommit(null)}
          >
            No limit
          </button>
        </div>
      )}
      <small>{help}</small>
    </div>
  );
}
