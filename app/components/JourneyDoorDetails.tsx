"use client";
import dynamic from "next/dynamic";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  BusFront,
  TrainFront,
  Plane,
  Footprints,
  Navigation,
  BookOpen,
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
function RouteOption({ route }: { route: LocalRoute }) {
  const [showMap, setShowMap] = useState(false);
  return (
    <div className="mt-3 space-y-3">
      <p className="text-xs font-semibold text-slate-700">
        {time(route.departure)} → {time(route.arrival)} IST ·{" "}
        {route.durationMin} min
      </p>
      {route.steps.map((s, i) => {
        const Icon =
          s.mode === "WALK"
            ? Footprints
            : s.mode === "BUS"
              ? BusFront
              : s.mode === "CAR"
                ? Navigation
                : TrainFront;
        return (
          <div key={i} className="flex gap-3">
            <span className="mt-1 rounded-lg bg-white p-1.5 text-slate-500">
              <Icon size={14} />
            </span>
            <div className="min-w-0 text-xs leading-5">
              <p className="font-semibold text-slate-800">
                {s.mode === "CAR"
                  ? "Road estimate · vehicle unconfirmed"
                  : s.mode.replaceAll("_", " ")}
                {s.line ? ` · ${s.line}` : ""}
                {s.headsign ? ` towards ${s.headsign}` : ""}
              </p>
              <p className="text-slate-600">
                {s.from} → {s.to}
              </p>
              <p className="text-[11px] text-slate-600">
                {time(s.departure)} · {s.durationMin} min
                {s.distanceM ? ` · ${s.distanceM} m` : ""} ·{" "}
                {s.realtime ? "Live prediction" : "Scheduled / estimated"}
              </p>
              {s.instructions.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] text-violet">
                    Directions & timing notes
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {s.instructions.map((line, n) => (
                      <li key={n} className="text-slate-600">
                        {line}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </div>
        );
      })}
      <a
        href={route.attributionUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-[10px] leading-5 text-slate-600 underline"
      >
        {route.provider}
        <ArrowUpRight size={11} />
      </a>
      {route.attributions?.map((a) => (
        <a
          key={a.url}
          href={a.url}
          target="_blank"
          rel="noreferrer"
          className="block text-[10px] leading-5 text-slate-600 underline"
        >
          {a.name}
        </a>
      ))}
      {route.steps.some((s) => s.geometry?.length) && (
        <div>
          <button
            type="button"
            aria-expanded={showMap}
            onClick={() => setShowMap(!showMap)}
            className="min-h-9 text-xs font-semibold text-violet"
          >
            {showMap ? "Hide local map" : "Map this local connection"}
          </button>
          {showMap && <LocalRouteMap route={route} />}
        </div>
      )}
    </div>
  );
}
function LocalConnectionBlock({ connection }: { connection: LocalConnection }) {
  return (
    <div
      className={`rounded-xl border p-4 ${connection.status === "infeasible" ? "border-red-200 bg-red-50" : "border-slate-200 bg-white"}`}
    >
      <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-600">
        <Footprints size={13} />
        {connection.kind === "first-mile"
          ? "01 / Leave your door"
          : connection.kind === "last-mile"
            ? "Final / Reach your destination"
            : "Transfer / Make your connection"}
      </p>
      <p className="mt-2 text-xs font-semibold text-slate-800">
        {connection.from} → {connection.to}
      </p>
      {connection.arriveBy && (
        <p className="mt-1 text-[11px] text-slate-600">
          Be there by {time(connection.arriveBy)} IST · boarding allowance
          included
        </p>
      )}
      <p className="mt-2 text-xs leading-5 text-slate-600">
        {connection.message}
      </p>
      {connection.routes[0] && <RouteOption route={connection.routes[0]} />}{" "}
      {connection.routes.length > 1 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-violet">
            {connection.routes.length - 1} other local option
            {connection.routes.length > 2 ? "s" : ""}
          </summary>
          {connection.routes.slice(1).map((r, i) => (
            <RouteOption key={i} route={r} />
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
}: {
  journey: AnnotatedJourney;
  date: string;
  preferences?: DoorPreferences;
  initialOverrides?: Record<string, DoorPoint>;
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
    onPlanChange?.(query.data, overrides, query.isFetching);
  }, [query.data, overrides, query.isFetching, onPlanChange]);
  return (
    <section aria-label="Complete journey timeline">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-slate-900">The whole journey</h3>
        <span className="text-[10px] text-slate-600">All times IST</span>
      </div>
      {query.isPending && (
        <p role="status" className="mb-4 text-xs text-slate-600">
          Checking local routes and access guidance…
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
            <LocalConnectionBlock connection={first} />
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
            <li key={i} className="wayvaya-timeline-step">
              <div className="rounded-xl border border-violet-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <span className="rounded-lg bg-violet-50 p-2 text-violet">
                      <Icon size={16} />
                    </span>
                    {leg.trainName}{" "}
                    <span className="font-normal text-slate-600">
                      {leg.trainNo}
                    </span>
                  </p>
                  <span
                    className={`rounded-full px-2 py-1 text-[10px] font-medium ${leg.availability?.category === "AVAILABLE" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}
                  >
                    {leg.availability?.rawStatus || "Availability unknown"}
                  </span>
                </div>
                <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <p className="font-semibold text-slate-800">
                      {time(departure)}
                    </p>
                    <p className="mt-1 text-slate-600">
                      {from?.label || leg.boardingStation || leg.from}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-800">
                      {time(arrival)}
                    </p>
                    <p className="mt-1 text-slate-600">
                      {to?.label || leg.deboardingStation || leg.to}
                    </p>
                  </div>
                </div>
                {leg.isSameTrainSplit && (
                  <p className="mt-3 text-xs text-violet">
                    Same-train ticket split: keep both tickets and check seat
                    changes.
                  </p>
                )}
                {leg.boardingStation && leg.boardingStation !== leg.from && (
                  <p className="mt-3 text-xs leading-5 text-amber-900">
                    Ticket origin is {leg.from}; actual boarding is{" "}
                    {leg.boardingStation}. Confirm the permitted boarding-point
                    change with your booking provider.
                  </p>
                )}
                {leg.deboardingStation && leg.deboardingStation !== leg.to && (
                  <p className="mt-3 text-xs leading-5 text-amber-900">
                    Ticket destination is {leg.to}; planned alighting is{" "}
                    {leg.deboardingStation}. Confirm the longer ticket and
                    actual stop with your booking provider.
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {getLegBookingOptions(leg, date).map((p) => (
                    <a
                      key={p.id}
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      className="wayvaya-button-secondary"
                    >
                      Open {p.name}
                      <ArrowUpRight size={12} />
                    </a>
                  ))}
                </div>
                {from && <StopNotes stop={from} />}{" "}
                {to && to.code !== from?.code && <StopNotes stop={to} />}
              </div>
              {transfer && (
                <div className="mt-4">
                  <LocalConnectionBlock connection={transfer} />
                </div>
              )}
            </li>
          );
        })}
        {last && (
          <li className="wayvaya-timeline-step">
            <LocalConnectionBlock connection={last} />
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
