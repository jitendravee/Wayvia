"use client";
import dynamic from "next/dynamic";
import { useState, useEffect, Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  BusFront,
  TrainFront,
  Plane,
  Footprints,
  Navigation,
  BookOpen,
  MapPin,
  ArrowRight,
  Clock3,
} from "lucide-react";
import type {
  DoorPreferences,
  DoorPoint,
  DoorPlan,
  LocalConnection,
  LocalRoute,
  DoorStop,
} from "@/lib/door-to-door/types";
import type { AnnotatedJourney } from "../types";
import { getLegBookingOptions } from "@/lib/bookingLinks";
import DoorPointInput from "./DoorPointInput";
import { AvailabilityPill } from "./JourneyCard";
const LocalRouteMap = dynamic(() => import("./LocalRouteMap"), { ssr: false });
const time = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
const icons = { train: TrainFront, bus: BusFront, flight: Plane };
function RouteOption({
  route,
  connection,
  onShowMap,
}: {
  route: LocalRoute;
  connection: LocalConnection;
  onShowMap?: (id: string, route: LocalRoute) => void;
}) {
  const [showMap, setShowMap] = useState(false);
  const shortTime = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return (
    <div className="wv-local-route">
      <div className="wv-local-meta">
        <Clock3 size={12} />
        {shortTime(route.departure)}–{shortTime(route.arrival)} ·{" "}
        {route.durationMin} min <span>Scheduled / estimated</span>
      </div>
      <ol className="wv-local-steps">
        {route.steps.map((step, i) => {
          const Icon =
            step.mode === "WALK"
              ? Footprints
              : step.mode === "BUS"
                ? BusFront
                : step.mode === "CAR"
                  ? Navigation
                  : TrainFront;
          const friendly = (name: string, fallback: string) =>
            /^[\d.,\s-]+$/.test(name) ? fallback : name;
          const from = friendly(
              step.from === "START" ? connection.from : step.from,
              "Your starting point",
            ),
            to = friendly(
              step.to === "END" ? connection.to : step.to,
              "Your destination",
            );
          return (
            <li key={i}>
              <time dateTime={step.departure}>{shortTime(step.departure)}</time>
              <span
                className={`wv-step-icon ${step.mode === "WALK" ? "is-walk" : ""}`}
              >
                <Icon size={14} />
              </span>
              <div>
                <strong>
                  {step.mode === "WALK"
                    ? "Walk"
                    : step.mode === "CAR"
                      ? "Road estimate · vehicle unconfirmed"
                      : step.line
                        ? `${step.mode === "BUS" ? "Bus" : step.mode.replaceAll("_", " ")} ${step.line}`
                        : step.mode.replaceAll("_", " ")}
                </strong>
                <p>
                  {from} <ArrowRight size={11} /> {to}
                </p>
                <small>
                  {step.durationMin} min
                  {step.distanceM ? ` · ${step.distanceM} m` : ""}
                  {step.realtime ? " · Provider prediction" : ""}
                </small>
                {step.instructions.length > 0 && (
                  <details className="wv-step-notes">
                    <summary>Directions</summary>
                    {step.instructions.map((instruction, n) => (
                      <p key={n}>{instruction}</p>
                    ))}
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {route.steps.some((step) => step.geometry?.length) && (
        <button
          type="button"
          className="wv-text-button"
          onClick={() =>
            onShowMap ? onShowMap(connection.id, route) : setShowMap(!showMap)
          }
        >
          <MapPin size={13} />
          {showMap ? "Hide local map" : "Show this connection on map"}
        </button>
      )}
      {showMap && <LocalRouteMap route={route} />}
      <details className="wv-source-notes">
        <summary>Timetable & source information</summary>
        <p>{connection.message}</p>
        <a href={route.attributionUrl} target="_blank" rel="noreferrer">
          {route.provider} <ArrowUpRight size={11} />
        </a>
        {route.attributions?.map((a) => (
          <a key={a.url} href={a.url} target="_blank" rel="noreferrer">
            {a.name} <ArrowUpRight size={11} />
          </a>
        ))}
      </details>
    </div>
  );
}
function LocalConnectionBlock({
  connection,
  onShowMap,
}: {
  connection: LocalConnection;
  onShowMap?: (id: string, route: LocalRoute) => void;
}) {
  const trouble = ["unresolved", "unavailable", "infeasible"].includes(
    connection.status,
  );
  return (
    <div className={`wv-local-connection ${trouble ? "needs-check" : ""}`}>
      <div className="wv-connection-heading">
        <span className="wv-connection-icon">
          <Footprints size={15} />
        </span>
        <div>
          <span className="wv-eyebrow">
            {connection.kind === "first-mile"
              ? "First mile"
              : connection.kind === "last-mile"
                ? "Last mile"
                : "Connection"}
          </span>
          <h4>
            {connection.kind === "first-mile"
              ? "Get to your departure station"
              : connection.kind === "last-mile"
                ? "Reach your final destination"
                : connection.status === "stay-on-board"
                  ? "Stay on the same train"
                  : "Make your connection"}
          </h4>
        </div>
      </div>
      {connection.arriveBy && (
        <p className="wv-arrive-by">
          Be at the station by <strong>{time(connection.arriveBy)} IST</strong>
        </p>
      )}
      {trouble && <p className="wv-connection-warning">{connection.message}</p>}
      {!connection.routes.length && !trouble && (
        <p className="wv-arrive-by">{connection.message}</p>
      )}
      {connection.routes[0] && (
        <RouteOption
          route={connection.routes[0]}
          connection={connection}
          onShowMap={onShowMap}
        />
      )}
      {connection.routes.length > 1 && (
        <details className="wv-other-options">
          <summary>
            {connection.routes.length - 1} other local option
            {connection.routes.length > 2 ? "s" : ""}
          </summary>
          {connection.routes.slice(1).map((route, i) => (
            <RouteOption
              key={i}
              route={route}
              connection={connection}
              onShowMap={onShowMap}
            />
          ))}
        </details>
      )}
    </div>
  );
}
function StopNotes({ stop }: { stop: DoorStop }) {
  return (
    <div className="mt-3">
      {stop.evidence.map((e) => (
        <details key={e.id} className="mt-2 rounded-lg bg-violet-50/70 p-3">
          <summary className="cursor-pointer text-[11px] font-semibold text-violet">
            <BookOpen size={12} className="mr-1 inline" />
            {e.historical
              ? "Historical access note · reconfirm"
              : "Published access guidance"}
            {e.page ? ` · page ${e.page}` : ""}
          </summary>
          <blockquote className="mt-3 whitespace-pre-line text-xs leading-6 text-slate-700">
            {e.text}
          </blockquote>
          <p className="mt-2 text-[11px] leading-5 text-slate-600">{e.note}</p>
          <a
            href={e.url}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-[11px] text-violet underline"
          >
            {e.title}
            <ArrowUpRight size={11} />
          </a>
        </details>
      ))}
    </div>
  );
}
export default function JourneyDoorDetails({
  journey,
  date,
  preferences = { boardingBufferMin: 30 },
  initialOverrides = {},
  onPlanChange,
  onShowMap,
}: {
  journey: AnnotatedJourney;
  date: string;
  preferences?: DoorPreferences;
  initialOverrides?: Record<string, DoorPoint>;
  onShowMap?: (connectionId: string, route: LocalRoute) => void;
  onPlanChange?: (
    plan: DoorPlan | undefined,
    overrides: Record<string, DoorPoint>,
    pending: boolean,
  ) => void;
}) {
  const [overrides, setOverrides] =
      useState<Record<string, DoorPoint>>(initialOverrides),
    [draft, setDraft] = useState<DoorPoint>(),
    [editing, setEditing] = useState<string | null>(null);
  const legs = journey.legs.map((l) => ({
    mode: l.mode,
    from: l.from,
    to: l.to,
    trainNo: l.trainNo,
    trainName: l.trainName,
    depAbsMin: l.depAbsMin,
    arrAbsMin: l.arrAbsMin,
    boardingStation: l.boardingStation,
    deboardingStation: l.deboardingStation,
    boardingPoint: l.boardingPoint,
    alightingPoint: l.alightingPoint,
    isSameTrainSplit: l.isSameTrainSplit,
    source: l.source,
    isGap: l.isGap,
  }));
  const body = { date, legs, preferences, overrides };
  const query = useQuery<DoorPlan>({
    queryKey: ["journey-door-details", body],
    initialData: Object.keys(overrides).length ? undefined : journey.doorPlan,
    staleTime: 300000,
    placeholderData: (previous: DoorPlan | undefined) => previous,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const r = await fetch("/api/journey/details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Local details unavailable");
      return d;
    },
  });
  const plan = query.data,
    first = plan?.connections.find((c) => c.kind === "first-mile"),
    last = plan?.connections.find((c) => c.kind === "last-mile");
  useEffect(() => {
    onPlanChange?.(
      query.isPlaceholderData || query.error ? undefined : query.data,
      overrides,
      query.isFetching || query.isPlaceholderData,
    );
  }, [
    query.data,
    overrides,
    query.isFetching,
    query.isPlaceholderData,
    query.error,
    onPlanChange,
  ]);
  return (
    <section aria-label="Complete journey timeline">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-slate-900">The whole journey</h3>
        <span className="text-[10px] text-slate-600">All times IST</span>
      </div>
      {query.isFetching && (
        <p role="status" className="mb-4 text-xs text-slate-600">
          Updating local routes and access guidance…
        </p>
      )}
      {query.error && (
        <p role="alert" className="mb-4 text-xs text-red-700">
          {query.error.message}
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="ml-2 underline"
          >
            Retry
          </button>
        </p>
      )}
      <ol className="wayvaya-timeline">
        {first && (
          <li className="wayvaya-timeline-step">
            <LocalConnectionBlock connection={first} onShowMap={onShowMap} />
          </li>
        )}
        {journey.legs.map((leg, i) => {
          const Icon = icons[leg.mode],
            from = plan?.stops.find((s) => s.key === `${i}-from`),
            to = plan?.stops.find((s) => s.key === `${i}-to`),
            transfer = plan?.connections.find(
              (c) => c.kind === "transfer" && c.fromStopKey === `${i}-to`,
            );
          const departure = new Date(
              Date.parse(date + "T00:00:00+05:30") + leg.depAbsMin * 60000,
            ).toISOString(),
            arrival = new Date(
              Date.parse(date + "T00:00:00+05:30") + leg.arrAbsMin * 60000,
            ).toISOString();
          return (
            <Fragment key={i}>
              <li className="wayvaya-timeline-step wv-train-step">
                <div className="wv-train-heading">
                  <span className="wv-train-icon">
                    <Icon size={17} />
                  </span>
                  <div>
                    <span className="wv-eyebrow">
                      SERVICE {i + 1} · {leg.trainNo}
                    </span>
                    <h4>{leg.trainName}</h4>
                  </div>
                  <AvailabilityPill leg={leg} />
                </div>
                <div className="wv-rail-stops">
                  <div>
                    <time>{time(departure)}</time>
                    <i />
                    <p>
                      <strong>
                        {from?.label || leg.boardingStation || leg.from}
                      </strong>
                      <small>
                        Board here · {leg.boardingStation || leg.from}
                      </small>
                    </p>
                  </div>
                  <div>
                    <time>{time(arrival)}</time>
                    <i />
                    <p>
                      <strong>
                        {to?.label || leg.deboardingStation || leg.to}
                      </strong>
                      <small>
                        Alight here · {leg.deboardingStation || leg.to}
                      </small>
                    </p>
                  </div>
                </div>
                {leg.isSameTrainSplit && (
                  <p className="wv-ticket-tip">
                    Separate ticket for this section. Stay on board and check
                    whether your seat changes.
                  </p>
                )}
                {leg.boardingStation && leg.boardingStation !== leg.from && (
                  <p className="wv-ticket-tip">
                    Ticket origin: {leg.from}. Actual boarding:{" "}
                    {leg.boardingStation}. Confirm the boarding-point change
                    with the provider.
                  </p>
                )}
                {leg.deboardingStation && leg.deboardingStation !== leg.to && (
                  <p className="wv-ticket-tip">
                    Ticket destination: {leg.to}. Planned alighting:{" "}
                    {leg.deboardingStation}. Confirm the longer ticket with the
                    provider.
                  </p>
                )}
                <div className="wv-booking-links">
                  {getLegBookingOptions(leg, date).map((provider) => (
                    <a
                      key={provider.id}
                      href={provider.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {provider.name}
                      <ArrowUpRight size={11} />
                    </a>
                  ))}
                </div>
                {leg.mode === "bus" &&
                  leg.busStopOptions &&
                  (leg.busStopOptions.boarding.length > 0 ||
                    leg.busStopOptions.alighting.length > 0) && (
                    <details className="wv-bus-stop-options">
                      <summary>Bus boarding & drop-off options</summary>
                      {!!leg.busStopOptions.boarding.length && (
                        <p>
                          <strong>Boarding:</strong>{" "}
                          {leg.busStopOptions.boarding.join(" · ")}
                        </p>
                      )}
                      {!!leg.busStopOptions.alighting.length && (
                        <p>
                          <strong>Drop-off:</strong>{" "}
                          {leg.busStopOptions.alighting.join(" · ")}
                        </p>
                      )}
                      <p>
                        Options reported for this service. Confirm your chosen
                        stop and its departure time with the provider before
                        relying on a transfer.
                      </p>
                    </details>
                  )}
                {from && <StopNotes stop={from} />}{" "}
                {to && <StopNotes stop={to} />}
              </li>
              {transfer && (
                <li className="wayvaya-timeline-step">
                  <LocalConnectionBlock
                    connection={transfer}
                    onShowMap={onShowMap}
                  />
                </li>
              )}
            </Fragment>
          );
        })}
        {last && (
          <li className="wayvaya-timeline-step">
            <LocalConnectionBlock connection={last} onShowMap={onShowMap} />
          </li>
        )}
      </ol>
      {plan && (
        <details className="mt-5 border-t border-slate-200 pt-4">
          <summary className="cursor-pointer text-xs font-semibold text-slate-600">
            Refine boarding points & check assumptions
          </summary>
          <p className="mt-3 text-xs leading-5 text-slate-600">{plan.notice}</p>
          <div className="mt-3 space-y-3">
            {plan.stops.map((s) => (
              <div key={s.key}>
                <p className="text-xs font-semibold text-slate-700">
                  {s.label}
                </p>
                <p className="mt-1 text-[11px] text-slate-600">
                  {s.precision === "unknown"
                    ? "Exact boarding point missing"
                    : s.precision === "user-selected"
                      ? "Location selected by you"
                      : "Station position; entrance and platform are unverified"}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(editing === s.key ? null : s.key);
                    setDraft(undefined);
                  }}
                  className="mt-1 min-h-9 text-xs font-medium text-violet underline"
                >
                  Choose exact stop or entrance
                </button>
                {editing === s.key && (
                  <div className="mt-2">
                    <DoorPointInput
                      label="Exact point from your ticket or map"
                      value={draft}
                      onChange={setDraft}
                    />
                    <button
                      type="button"
                      disabled={!draft}
                      onClick={() => {
                        if (draft)
                          setOverrides({ ...overrides, [s.key]: draft });
                        setEditing(null);
                      }}
                      className="wayvaya-button-secondary mt-2"
                    >
                      Recalculate this connection
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            className="wayvaya-button-secondary mt-4"
          >
            {query.isFetching ? "Refreshing…" : "Refresh local routes"}
          </button>
        </details>
      )}
    </section>
  );
}
