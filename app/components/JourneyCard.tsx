"use client";
import {
  ArrowRight,
  ChevronRight,
  Clock3,
  TrainFront,
  BusFront,
  Plane,
  Footprints,
  Check,
  AlertCircle,
  Sparkles,
} from "lucide-react";
import type { AnnotatedJourney, AnnotatedLeg } from "../types";
import type { DoorPreferences } from "@/lib/door-to-door/types";
import { journeySeatStatus, physicalChanges } from "@/lib/score";
import {
  journeyCardTiming,
  journeyLegDetails,
  serviceEndpoint,
} from "@/lib/journey/presentation";
import { durationLabel } from "./status";
export function AvailabilityPill({
  leg,
}: {
  leg: AnnotatedLeg;
  compact?: boolean;
}) {
  const available = journeySeatStatus({ legs: [leg] }) === "available";
  return (
    <span className={`wv-leg-seat ${available ? "is-available" : ""}`}>
      {available ? <Check size={11} /> : null}
      {leg.availability?.category === "AVAILABLE" &&
      leg.availability.count === 0
        ? "No seats"
        : leg.availability?.rawStatus || "Not checked"}
    </span>
  );
}
const seatText = {
  available: "Seats available",
  rac: "RAC",
  waitlist: "Waitlisted",
  unknown: "Seats not verified",
  unavailable: "Seats unavailable",
};
const icons = { train: TrainFront, bus: BusFront, flight: Plane };
export default function JourneyCard({
  journey,
  rank = 1,
  isHighlighted = false,
  onMouseEnter,
  onMouseLeave,
  doorPreferences,
  searchDate,
  onInspect,
}: {
  journey: AnnotatedJourney;
  tag?: string;
  rank?: number;
  isHighlighted?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  searchDate?: string;
  doorPreferences?: DoorPreferences;
  onInspect?: (view: "map" | "timeline") => void;
}) {
  const state = journeySeatStatus(journey),
    first = journey.legs[0],
    last = journey.legs.at(-1)!;
  const timing = journeyCardTiming(journey, searchDate),
    complete = timing.isDoorToDoor,
    departure = timing.departure,
    arrival = timing.arrival,
    startDate = timing.fromDate,
    endDate = timing.toDate;
  const shortDate = (date: string) =>
    new Date(date + "T12:00:00Z").toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
    });
  const changes = physicalChanges(journey),
    duration = durationLabel(timing.durationMin);
  const local =
    journey.connectionSupport === "supported"
      ? "Local routes checked"
      : journey.connectionSupport === "infeasible"
        ? "Transfer does not fit"
        : journey.connectionSupport === "estimated"
          ? "Local times estimated"
          : "Local connections need checking";
  const access = (kind: "first-mile" | "last-mile") => {
    const connection = journey.doorPlan?.connections.find(
      (c) => c.kind === kind && c.status === "planned",
    );
    const step = connection?.routes[0]?.steps.find((s) => s.mode !== "WALK");
    if (!step) return <Footprints size={13} />;
    const Icon = step.mode === "BUS" ? BusFront : TrainFront;
    return (
      <span
        className="wv-service wv-local-service"
        title={step.from + " → " + step.to}
      >
        <Icon size={14} />
        <b>{step.line || step.mode.toLowerCase()}</b>
        <ChevronRight size={12} />
      </span>
    );
  };
  return (
    <article
      id={`journey-card-${rank}`}
      data-seat-status={state}
      data-connection-support={journey.connectionSupport || "incomplete"}
      className={`wv-option ${isHighlighted ? "is-selected" : ""}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <button
        className="wv-option-main"
        type="button"
        onClick={() => onInspect?.("map")}
        aria-pressed={isHighlighted}
        aria-label={`Inspect journey option ${rank}`}
      >
        <div className="wv-option-top">
          <span className={`wv-seat-badge is-${state}`}>
            {state === "available" ? (
              <Check size={12} />
            ) : (
              <AlertCircle size={12} />
            )}{" "}
            {seatText[state]}
          </span>
          {rank === 1 && (
            <span className="wv-recommend">
              <Sparkles size={12} />
              {state === "available" ? "Best with seats" : "Top match"}
            </span>
          )}
          <span className="wv-option-number">
            {String(rank).padStart(2, "0")}
          </span>
        </div>
        <div className="wv-option-times">
          <div>
            <strong>{departure}</strong>
            <span>
              {complete && doorPreferences?.origin
                ? doorPreferences.origin.label
                : serviceEndpoint(first, "from")}
            </span>
            {startDate && (
              <small className="wv-option-date">{shortDate(startDate)}</small>
            )}
          </div>
          <div className="wv-duration">
            <span>{duration}</span>
            <i />
            <small>
              {changes === 0
                ? "Direct"
                : `${changes} change${changes === 1 ? "" : "s"}`}
            </small>
          </div>
          <div className="wv-arrival">
            <strong>
              {arrival}
              {timing.dayChange > 0 && <sup>+{timing.dayChange}</sup>}
            </strong>
            <span>
              {complete && doorPreferences?.destination
                ? doorPreferences.destination.label
                : serviceEndpoint(last, "to")}
            </span>
            {endDate && (
              <small className="wv-option-date">{shortDate(endDate)}</small>
            )}
          </div>
        </div>
        <div className="wv-service-strip">
          {doorPreferences?.origin && access("first-mile")}{" "}
          {doorPreferences?.origin && <span>Local access</span>}
          {doorPreferences?.destination && (
            <>
              <ChevronRight size={12} />
              {access("last-mile")}
            </>
          )}
        </div>
        <div
          className="wv-card-itinerary"
          aria-label="Services and transfer times"
        >
          {journeyLegDetails(journey, searchDate).map((step, i) => {
            const Icon = icons[step.leg.mode];
            return (
              <div key={i}>
                <div className="wv-card-service">
                  <Icon size={15} />
                  <strong>
                    {step.leg.mode === "train"
                      ? `${step.leg.trainNo} · ${step.leg.trainName}`
                      : step.leg.trainName}
                  </strong>
                  <AvailabilityPill leg={step.leg} />
                </div>
                <div className="wv-card-leg-route">
                  <div>
                    <b>{step.departure}</b>
                    <span>{step.from}</span>
                    {step.fromDate && <small>{shortDate(step.fromDate)}</small>}
                  </div>
                  <ArrowRight size={13} />
                  <div>
                    <b>{step.arrival}</b>
                    <span>{step.to}</span>
                    {step.toDate && <small>{shortDate(step.toDate)}</small>}
                  </div>
                </div>
                {step.transfer && (
                  <div
                    className={`wv-card-transfer ${step.transfer.minutes < 0 ? "is-invalid" : ""}`}
                  >
                    <Clock3 size={12} />
                    <span>
                      {step.transfer.minutes < 0
                        ? "Connection overlaps — review timings"
                        : step.transfer.sameTrain
                          ? `${durationLabel(step.transfer.minutes)} halt · Same train · ticket split at ${step.transfer.from}. Seat or coach may change.`
                          : `${durationLabel(step.transfer.minutes)} ${step.transfer.sameStop ? `wait at ${step.transfer.from}` : `transfer window · ${step.transfer.from} → ${step.transfer.to}`}`}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="wv-option-bottom">
          <span>
            <Clock3 size={12} />
            {complete ? "Door to door" : "Intercity journey"}
          </span>
          <div className="wv-option-fare">
            <strong>
              {journey.totalFare === null
                ? "Fare pending"
                : `₹${journey.totalFare.toLocaleString("en-IN")}`}
            </strong>
            <small>
              {journey.legs.some((l) => l.fareSource === "batch-estimate")
                ? "Intercity estimate"
                : "Intercity fare"}
            </small>
          </div>
        </div>
      </button>
      <div className="wv-option-footer">
        <span
          className={
            journey.connectionSupport === "supported" ? "is-checked" : ""
          }
        >
          <i />
          {local}
        </span>
        <button
          type="button"
          onClick={() => onInspect?.("timeline")}
          aria-label={`View journey ${rank} timeline`}
        >
          Journey details <ArrowRight size={13} />
        </button>
      </div>
    </article>
  );
}
