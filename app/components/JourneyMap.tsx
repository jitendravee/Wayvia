"use client";
import dynamic from "next/dynamic";
import { useMemo } from "react";
import { MapPin, Route } from "lucide-react";
import type { AnnotatedJourney } from "../types";
import type { DoorPreferences, LocalRoute } from "@/lib/door-to-door/types";
import { buildJourneyMap } from "@/lib/journey/map-model";
const MapCanvas = dynamic(() => import("./JourneyMapCanvas"), {
  ssr: false,
  loading: () => (
    <div className="wv-map-loading">
      <Route size={24} />
      <span>Preparing your route map…</span>
    </div>
  ),
});
export default function JourneyMap({
  journey,
  preferences,
  focus = "all",
  onFocusChange,
  localOverride,
  compact = false,
}: {
  journey: AnnotatedJourney;
  preferences?: DoorPreferences;
  focus?: string;
  onFocusChange?: (id: string) => void;
  localOverride?: { connectionId: string; route: LocalRoute };
  compact?: boolean;
}) {
  const model = useMemo(
    () => buildJourneyMap(journey, preferences, localOverride),
    [journey, preferences, localOverride],
  );
  return (
    <div
      className={`wv-route-map ${compact ? "is-compact" : ""}`}
      aria-label="Selected journey map"
    >
      <div className="wv-map-canvas">
        {model.markers.length > 0 ? (
          <MapCanvas model={model} focus={focus} />
        ) : (
          <div className="wv-map-loading">
            <MapPin size={24} />
            <span>
              Exact boarding and arrival points are not available for this
              route.
            </span>
          </div>
        )}
      </div>
      {onFocusChange && model.focuses.length > 0 && (
        <div className="wv-map-focus">
          <button
            type="button"
            aria-pressed={focus === "all"}
            onClick={() => onFocusChange("all")}
          >
            Whole journey
          </button>
          {model.focuses.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={focus === f.id}
              onClick={() => onFocusChange(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
      <div className="wv-map-legend">
        <span>
          <i className="wv-key-rail" />
          Intercity connection
        </span>
        <span>
          <i className="wv-key-local" />
          Local route
        </span>
        <span className="wv-map-note">
          Intercity lines connect stops; they do not show exact tracks.
          {model.unmappedServices > 0
            ? " Some service segments have no verified coordinates; all steps remain in the timeline."
            : ""}
        </span>
      </div>
    </div>
  );
}
