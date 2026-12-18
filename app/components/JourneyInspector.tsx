"use client";
import { useState, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Map, List, ArrowRight, Lightbulb, Ticket, X } from "lucide-react";
import type { AnnotatedJourney } from "../types";
import type {
  DoorPreferences,
  DoorPlan,
  DoorPoint,
  LocalRoute,
} from "@/lib/door-to-door/types";
import { journeySeatStatus, SEAT_LABEL, journeySignature } from "@/lib/score";
import { getStationCoord } from "@/lib/geo";
import JourneyMap from "./JourneyMap";
import JourneyDoorDetails from "./JourneyDoorDetails";
import JourneyShareButton from "./JourneyShareButton";
export type JourneyDraft = {
  plan?: DoorPlan;
  overrides: Record<string, DoorPoint>;
};
export default function JourneyInspector({
  journey,
  rank,
  date,
  travelClass = "3A",
  quota = "GN",
  preferences,
  view,
  onViewChange,
  onClose,
  initiallySaved = false,
  initialDraft,
  onSaved,
  onDraftChange,
}: {
  journey: AnnotatedJourney;
  rank: number;
  date: string;
  travelClass?: string;
  quota?: string;
  preferences?: DoorPreferences;
  view: "map" | "timeline";
  onViewChange: (view: "map" | "timeline") => void;
  onClose?: () => void;
  initiallySaved?: boolean;
  initialDraft?: JourneyDraft;
  onSaved?: (id: string) => void;
  onDraftChange?: (id: string, draft: JourneyDraft) => void;
}) {
  const [focus, setFocus] = useState("all"),
    [localOverride, setLocalOverride] = useState<{
      connectionId: string;
      route: LocalRoute;
    }>(),
    [saving, setSaving] = useState(false),
    [savedHere, setSaved] = useState(false),
    [error, setError] = useState("");
  const [details, setDetails] = useState<{
    plan?: DoorPlan;
    overrides: Record<string, DoorPoint>;
    pending: boolean;
  }>({
    overrides: initialDraft?.overrides || {},
    plan: initialDraft?.plan,
    pending: false,
  });
  const saved = savedHere || initiallySaved;
  const queryClient = useQueryClient();
  const identity = journey.journeyId || journeySignature(journey);
  const onPlanChange = useCallback(
    (
      plan: DoorPlan | undefined,
      overrides: Record<string, DoorPoint>,
      pending: boolean,
    ) => {
      setDetails({ plan, overrides, pending });
      onDraftChange?.(identity, { plan, overrides });
    },
    [identity, onDraftChange],
  );
  const mappedJourney = details.plan
    ? { ...journey, doorPlan: details.plan }
    : journey;
  const canSave =
    !!journey.searchId &&
    !!journey.journeyId &&
    journey.connectionSupport !== "infeasible" &&
    !details.pending &&
    !(Object.keys(details.overrides).length && !details.plan);
  const missing = mappedJourney.doorPlan?.connections.find((c) =>
    ["unresolved", "unavailable", "infeasible"].includes(c.status),
  );
  const split = journey.legs.some((l) => l.isSameTrainSplit);
  const tip = missing
    ? {
        title: "Check this connection before booking",
        text: `${missing.from} → ${missing.to}. ${missing.status === "infeasible" ? "The available transfer time does not fit." : "Local directions are not verified for this leg. Confirm transport and allow enough transfer time."}`,
      }
    : split
      ? {
          title: "One train. Separate tickets.",
          text: "Keep every split ticket handy. Your coach or seat may change at the split station.",
        }
      : {
          title: "A little breathing room helps",
          text: `Allow ${mappedJourney.doorPlan?.boardingBufferMin ?? preferences?.boardingBufferMin ?? 30} minutes before boarding. Confirm your platform with the station display or operator.`,
        };
  async function save() {
    setSaving(true);
    setError("");
    try {
      const r = await fetch("/api/v1/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          searchId: journey.searchId,
          journeyId: journey.journeyId,
          overrides: details.overrides,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Could not save journey");
      setSaved(true);
      onSaved?.(identity);
      await queryClient.invalidateQueries({ queryKey: ["active-trips"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save journey");
    } finally {
      setSaving(false);
    }
  }
  const stops = [
    journey.legs[0].boardingStation || journey.legs[0].from,
    ...journey.legs.map((l) => l.deboardingStation || l.to),
  ].filter((s, i, all) => i === 0 || s !== all[i - 1]);
  return (
    <section className="wv-inspector" aria-label="Selected journey details">
      <header className="wv-inspector-header">
        <div>
          <span className="wv-eyebrow">
            YOUR JOURNEY · OPTION {String(rank).padStart(2, "0")}
          </span>
          <h2>
            {view === "map" ? "See the whole picture" : "Every step, in order"}
          </h2>
          <p>
            {new Date(date + "T12:00:00Z").toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}{" "}
            {journey.legs.some((leg) => leg.mode === "train")
              ? `· Train ${travelClass} · ${quota}`
              : "· Bus services"}{" "}
            · All times IST
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            className="wv-icon-button"
            aria-label="Close journey details"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        )}
      </header>
      <div
        className="wv-inspector-tabs"
        role="tablist"
        aria-label="Journey view"
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const current = (event.target as HTMLElement).closest("button")?.id;
          const next = current === "journey-map-tab" ? "timeline" : "map";
          onViewChange(next);
          event.currentTarget
            .querySelector<HTMLButtonElement>(
              next === "map" ? "#journey-map-tab" : "#journey-timeline-tab",
            )
            ?.focus();
        }}
      >
        <button
          type="button"
          role="tab"
          id="journey-map-tab"
          tabIndex={view === "map" ? 0 : -1}
          aria-selected={view === "map"}
          aria-controls="journey-map-panel"
          onClick={() => {
            setFocus("all");
            setLocalOverride(undefined);
            onViewChange("map");
          }}
        >
          <Map size={15} />
          Map overview
        </button>
        <button
          type="button"
          role="tab"
          id="journey-timeline-tab"
          tabIndex={view === "timeline" ? 0 : -1}
          aria-selected={view === "timeline"}
          aria-controls="journey-timeline-panel"
          onClick={() => onViewChange("timeline")}
        >
          <List size={15} />
          Step-by-step
        </button>
      </div>
      <div className="wv-inspector-content">
        <div
          id="journey-map-panel"
          role="tabpanel"
          aria-labelledby="journey-map-tab"
          hidden={view !== "map"}
        >
          {view === "map" && (
            <JourneyMap
              journey={mappedJourney}
              preferences={preferences}
              focus={focus}
              onFocusChange={setFocus}
              localOverride={localOverride}
            />
          )}
          <div className="wv-stop-overview">
            {stops.map((code, i) => (
              <div key={`${code}-${i}`}>
                <span>{String(i + 1).padStart(2, "0")}</span>
                <p>
                  <strong>{getStationCoord(code)?.name || code}</strong>
                  <small>
                    {i === 0
                      ? "Board your first service"
                      : i === stops.length - 1
                        ? "Your arrival station"
                        : "Change / ticket split"}{" "}
                    · {code}
                  </small>
                </p>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="wv-text-button"
            onClick={() => onViewChange("timeline")}
          >
            See walking, services & transfers <ArrowRight size={14} />
          </button>
        </div>
        <div
          id="journey-timeline-panel"
          role="tabpanel"
          aria-labelledby="journey-timeline-tab"
          hidden={view !== "timeline"}
        >
          <JourneyDoorDetails
            journey={journey}
            date={date}
            preferences={preferences}
            initialOverrides={details.overrides}
            onPlanChange={onPlanChange}
            onShowMap={(connectionId, route) => {
              setFocus(connectionId);
              setLocalOverride({ connectionId, route });
              onViewChange("map");
            }}
          />
        </div>
        <aside className="wv-journey-tip">
          <Lightbulb size={17} />
          <div>
            <strong>{tip.title}</strong>
            <p>{tip.text}</p>
          </div>
        </aside>
      </div>
      <footer className="wv-inspector-footer">
        <div className="wv-inspector-price">
          <strong>
            {journey.totalFare === null
              ? "Fare pending"
              : `₹${journey.totalFare.toLocaleString("en-IN")}`}
          </strong>
          <span>Intercity · local costs extra</span>
        </div>
        <button
          type="button"
          className="wv-save-button"
          disabled={!canSave || saving || saved}
          onClick={() => void save()}
        >
          <Ticket size={16} />
          {saved ? "Journey saved" : saving ? "Saving…" : "Choose journey"}
        </button>
        <JourneyShareButton journey={journey} searchDate={date} />
        <p className="wv-booking-note">
          {SEAT_LABEL[journeySeatStatus(journey)]}. Booking links are in the
          step-by-step view.
        </p>
        {error && (
          <p role="alert" className="text-xs text-red-700">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="text-xs text-emerald-800">
            Saved to Your journeys. Tickets are confirmed separately.
          </p>
        )}
      </footer>
    </section>
  );
}
