"use client";
import { useState, useCallback } from "react";
import dynamic from "next/dynamic";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BusFront,
  ChevronDown,
  Clock3,
  Map,
  TrainFront,
  Plane,
  Navigation,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import type { AnnotatedJourney, AnnotatedLeg } from "../types";
import type {
  DoorPreferences,
  DoorPlan,
  DoorPoint,
} from "@/lib/door-to-door/types";
import { journeySeatStatus, SEAT_LABEL, physicalChanges } from "@/lib/score";
import { getStationCityName } from "@/lib/geo";
import { durationLabel } from "./status";
import JourneyDoorDetails from "./JourneyDoorDetails";
import JourneyShareButton from "./JourneyShareButton";
const RouteMap = dynamic(() => import("./RouteMap"), {
  ssr: false,
  loading: () => <div className="h-64 animate-pulse rounded-xl bg-slate-100" />,
});
const icons = { train: TrainFront, bus: BusFront, flight: Plane };
export function AvailabilityPill({
  leg,
}: {
  leg: AnnotatedLeg;
  compact?: boolean;
}) {
  const a = leg.availability;
  return (
    <span
      className={`rounded-full px-2 py-1 text-[10px] font-semibold ${journeySeatStatus({ legs: [leg] }) === "available" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}
    >
      {a?.category === "AVAILABLE" && a.count === 0
        ? "No seats reported"
        : a?.rawStatus || "Availability unknown"}
    </span>
  );
}
export default function JourneyCard({
  journey,
  tag,
  rank,
  isHighlighted = false,
  onMouseEnter,
  onMouseLeave,
  searchDate,
  doorPreferences,
}: {
  journey: AnnotatedJourney;
  tag?: string;
  rank?: number;
  isHighlighted?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  searchDate?: string;
  doorPreferences?: DoorPreferences;
}) {
  const [expanded, setExpanded] = useState(rank === 1),
    [showMap, setShowMap] = useState(false),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  const queryClient = useQueryClient();
  const [details, setDetails] = useState<{
    plan?: DoorPlan;
    overrides: Record<string, DoorPoint>;
    pending: boolean;
  }>({ overrides: {}, pending: false });
  const onPlanChange = useCallback(
    (
      plan: DoorPlan | undefined,
      overrides: Record<string, DoorPoint>,
      pending: boolean,
    ) => setDetails({ plan, overrides, pending }),
    [],
  );
  const seatState = journeySeatStatus(journey);
  const first = journey.legs[0],
    last = journey.legs.at(-1)!;
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const departure = journey.doorDeparture
      ? time(journey.doorDeparture)
      : first.departure.replace(".", ":"),
    arrival = journey.doorArrival
      ? time(journey.doorArrival)
      : last.arrival.replace(".", ":");
  const support = journey.connectionSupport,
    canSave =
      !!journey.searchId &&
      !!journey.journeyId &&
      support !== "infeasible" &&
      !details.pending &&
      !(Object.keys(details.overrides).length && !details.plan);
  async function select() {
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
      await queryClient.invalidateQueries({ queryKey: ["active-trips"] });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save journey");
    } finally {
      setSaving(false);
    }
  }
  return (
    <article
      id={rank ? `journey-card-${rank}` : undefined}
      data-seat-status={seatState}
      data-connection-support={support || "incomplete"}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`wayvaya-journey scroll-mt-24 ${isHighlighted ? "ring-2 ring-violet-300" : ""} ${rank === 1 ? "wayvaya-journey-best" : ""}`}
    >
      <div className="p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
              {rank || 1}
            </span>
            {tag && (
              <span
                className={`rounded-full px-3 py-1 text-[10px] font-bold tracking-wide ${rank === 1 ? "bg-violet text-white" : "bg-violet-50 text-violet"}`}
              >
                {support === "incomplete"
                  ? "LOCAL CHECKS NEEDED"
                  : support === "infeasible"
                    ? "CONNECTION DOES NOT FIT"
                    : tag === "Best overall"
                      ? "BEST MATCH"
                      : tag === "Cheapest"
                        ? seatState === "available"
                          ? "LOWEST AVAILABLE FARE"
                          : "LOWEST FARE IN GROUP"
                        : tag.toUpperCase()}
              </span>
            )}
          </div>
          <span
            className={`flex items-center gap-1.5 text-[11px] font-medium ${support === "infeasible" ? "text-red-700" : support === "supported" ? "text-emerald-800" : "text-slate-600"}`}
          >
            {support === "supported" ? (
              <ShieldCheck size={13} />
            ) : (
              <AlertTriangle size={13} />
            )}{" "}
            {support === "supported"
              ? "Local connections checked"
              : support === "estimated"
                ? "Estimated local access"
                : support === "infeasible"
                  ? "Connection does not fit"
                  : "Local details need confirmation"}
          </span>
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3 text-2xl font-semibold tabular-nums tracking-tight text-slate-950 sm:text-3xl">
              <span>{departure}</span>
              <span className="h-px w-10 bg-slate-200 sm:w-16" />
              <span>{arrival}</span>
              {last.arrAbsMin >= 1440 && (
                <sup className="text-[11px] font-medium text-slate-500">
                  +{Math.floor(last.arrAbsMin / 1440)}d
                </sup>
              )}
            </div>
            <p className="mt-2 break-words text-xs text-slate-600">
              {journey.doorDeparture
                ? doorPreferences?.origin?.label
                : getStationCityName(first.boardingStation || first.from)}{" "}
              <ArrowRight size={12} className="mx-1 inline" />{" "}
              {journey.doorArrival
                ? doorPreferences?.destination?.label
                : getStationCityName(last.deboardingStation || last.to)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xl font-semibold tabular-nums text-slate-950">
              {journey.totalFare === null
                ? "Fare pending"
                : `₹${journey.totalFare.toLocaleString("en-IN")}`}
            </p>
            <p className="mt-1 text-[10px] text-slate-600">
              {journey.totalFare === null
                ? "Some prices unavailable"
                : journey.legs.some((l) => l.fareSource === "batch-estimate")
                  ? "Intercity estimate · local costs extra"
                  : "Intercity fares · local costs extra"}
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="wayvaya-stat">
            <Clock3 size={13} />
            {durationLabel(journey.doorDurationMin ?? journey.totalDurationMin)}
            {journey.doorDurationMin ? " door to door" : " between services"}
          </span>
          <span className="wayvaya-stat">
            {physicalChanges(journey) === 0
              ? "Direct intercity"
              : `${physicalChanges(journey)} intercity change${physicalChanges(journey) === 1 ? "" : "s"}`}
          </span>
          <span
            data-seat-status={seatState}
            className={`inline-flex items-center rounded-lg px-2.5 py-1.5 text-xs font-semibold ${seatState === "available" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}
          >
            {SEAT_LABEL[seatState]}
          </span>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          {doorPreferences?.origin && (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600">
              <Navigation size={13} />
              Local access
            </span>
          )}
          {journey.legs.map((l, i) => {
            const Icon = icons[l.mode];
            return (
              <span
                key={i}
                className="inline-flex items-center gap-2 text-slate-400"
              >
                {i > 0 && <ArrowRight size={12} />}
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-violet-50 px-2 py-1.5 text-[11px] font-medium text-violet">
                  <Icon size={14} />
                  {l.trainNo}
                  <AvailabilityPill leg={l} compact />
                </span>
              </span>
            );
          })}
          {doorPreferences?.destination && (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600">
              <Navigation size={13} />
              Final connection
            </span>
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="inline-flex min-h-10 items-center gap-2 text-xs font-semibold text-violet"
          >
            {expanded ? "Hide journey details" : "See the whole journey"}
            <ChevronDown size={15} className={expanded ? "rotate-180" : ""} />
          </button>
          <div className="flex items-center gap-2">
            {searchDate && (
              <JourneyShareButton journey={journey} searchDate={searchDate} />
            )}
            <button
              type="button"
              disabled={!canSave || saving || saved}
              onClick={() => void select()}
              className="wayvaya-button-primary"
            >
              <Navigation size={14} />
              {saved ? "Journey saved" : saving ? "Saving…" : "Choose journey"}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-xs text-red-700">
            {error}
          </p>
        )}
      </div>
      {expanded && (
        <div className="border-t border-slate-100 bg-slate-50/50 p-4 sm:p-6">
          {searchDate && (
            <JourneyDoorDetails
              journey={journey}
              date={searchDate}
              preferences={doorPreferences}
              initialOverrides={details.overrides}
              onPlanChange={onPlanChange}
            />
          )}
          <button
            type="button"
            onClick={() => setShowMap(!showMap)}
            aria-expanded={showMap}
            className="mt-4 inline-flex min-h-10 items-center gap-2 text-xs font-semibold text-violet"
          >
            <Map size={14} />
            {showMap ? "Hide route map" : "See intercity route on map"}
          </button>
          {showMap && <RouteMap legs={journey.legs} />}
        </div>
      )}
    </article>
  );
}
