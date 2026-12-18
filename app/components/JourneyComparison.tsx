"use client";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, MapPinned } from "lucide-react";
import type { AnnotatedJourney } from "../types";
import type { DoorPreferences } from "@/lib/door-to-door/types";
import { buildJourneyMap } from "@/lib/journey/map-model";
import { leadingAvailableJourneys } from "@/lib/journey/comparison";
import { journeySignature, physicalChanges } from "@/lib/score";
import { serviceEndpoint } from "@/lib/journey/presentation";
import { durationLabel } from "./status";

const Canvas = dynamic(() => import("./JourneyComparisonCanvas"), {
  ssr: false,
  loading: () => (
    <div className="wv-map-loading">Preparing route comparison…</div>
  ),
});
const colors = ["#7052e8", "#12857d", "#d77920", "#3975b6", "#bc4f88"];
export default function JourneyComparison({
  journeys,
  preferences,
  selectedKey,
  onSelect,
  disabled,
}: {
  journeys: AnnotatedJourney[];
  preferences?: DoorPreferences;
  selectedKey: string | null;
  onSelect: (journey: AnnotatedJourney) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const routes = useMemo(
    () =>
      leadingAvailableJourneys(journeys).map((journey, i) => ({
        id: journeySignature(journey),
        rank: i + 1,
        color: colors[i],
        journey,
        model: buildJourneyMap(journey, preferences),
      })),
    [journeys, preferences],
  );
  if (!routes.length) return null;
  const unmapped = routes.filter((r) => r.model.unmappedServices > 0).length;
  return (
    <section
      className="wv-comparison"
      aria-label="Available journey route comparison"
      aria-busy={disabled}
    >
      <button
        type="button"
        className="wv-comparison-heading"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MapPinned size={20} />
        <span>
          <strong>
            Compare the top {routes.length}{" "}
            {routes.length === 1 ? "journey" : "journeys"} on the map
          </strong>
          <small>
            Seats available on every intercity service · select an option to
            inspect
          </small>
        </span>
        <ChevronDown size={18} />
      </button>
      {open && (
        <>
          <div className="wv-comparison-canvas">
            {routes.some((r) => r.model.segments.length > 0) ? (
              <Canvas
                routes={routes}
                selectedKey={selectedKey}
                onSelect={(id) => {
                  if (!disabled) {
                    const route = routes.find((r) => r.id === id);
                    if (route) onSelect(route.journey);
                  }
                }}
              />
            ) : (
              <div className="wv-map-loading">
                <MapPinned size={24} />
                <span>
                  Exact boarding and arrival coordinates are not available for
                  these services. Compare their routes below.
                </span>
              </div>
            )}
          </div>
          <div className="wv-comparison-options">
            {routes.map(({ journey, rank, color, id, model }) => (
              <button
                type="button"
                key={id}
                disabled={disabled}
                aria-pressed={selectedKey === id}
                onClick={() => onSelect(journey)}
              >
                <b style={{ background: color }}>{rank}</b>
                <span>
                  <strong>
                    {serviceEndpoint(journey.legs[0], "from")} →{" "}
                    {serviceEndpoint(journey.legs.at(-1)!, "to")}
                  </strong>
                  <small>
                    {durationLabel(journey.totalDurationMin)} ·{" "}
                    {physicalChanges(journey) === 0
                      ? "No changes"
                      : `${physicalChanges(journey)} ${physicalChanges(journey) === 1 ? "change" : "changes"}`}{" "}
                    ·{" "}
                    {journey.totalFare === null
                      ? "Fare pending"
                      : `₹${journey.totalFare.toLocaleString("en-IN")}`}
                    {model.unmappedServices > 0 ? " · Partly unmapped" : ""}
                  </small>
                </span>
              </button>
            ))}
          </div>
          <p className="wv-comparison-note">
            Dashed lines connect known stops; they are not exact tracks or
            driving directions. Overlapping routes may share the same line.
            {unmapped > 0
              ? ` ${unmapped} ${unmapped === 1 ? "option has" : "options have"} service segments without verified coordinates.`
              : ""}{" "}
            Seat availability can change before booking.
          </p>
        </>
      )}
    </section>
  );
}
