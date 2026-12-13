"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DoorPreferences, DoorPoint, DoorPlan, LocalRoute } from "@/lib/door-to-door/types";
import type { AnnotatedJourney } from "../types";
import DoorPointInput from "./DoorPointInput";

const time = (iso?: string) => iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
function RouteOption({ route }: { route: LocalRoute }) {
  return <div className="rounded-lg border border-slate-200 bg-white p-3">
    <p className="text-xs font-semibold">{time(route.departure)} → {time(route.arrival)} IST · {route.durationMin} min</p>
    <ol className="mt-2 space-y-2">{route.steps.map((step, i) => <li key={i} className="border-l-2 border-teal-200 pl-3 text-xs leading-5">
      <p className="font-semibold">{step.mode === "CAR" ? "Road / taxi estimate · vehicle unconfirmed" : step.mode.replaceAll("_", " ")}{step.line ? ` · ${step.line}` : ""}{step.headsign ? ` towards ${step.headsign}` : ""} · {step.durationMin} min{step.distanceM ? ` · ${Math.round(step.distanceM)} m` : ""}</p>
      <p>{step.from === "START" ? "Start point" : step.from} → {step.to === "END" ? "Destination point" : step.to}</p>
      <p className="text-slate-500">{time(step.departure)} → {time(step.arrival)} · {step.realtime ? "Provider realtime prediction" : "Scheduled / estimated · not live"}</p>
      {!!step.instructions.length && <details className="mt-1"><summary className="cursor-pointer text-teal-800">{route.provider.startsWith("Transitous") ? "Directions from OpenStreetMap" : step.mode === "WALK" ? "How this walking approach was estimated" : "Timetable notes"}</summary><ol className="mt-1 list-inside list-decimal">{step.instructions.map((s, n) => <li key={n}>{s}</li>)}</ol></details>}
    </li>)}</ol>
    <a href={route.attributionUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[11px] text-slate-500 underline">{route.provider} · data sources</a>
  </div>;
}

export default function JourneyDoorDetails({ journey, date, preferences = { boardingBufferMin: 30 } }: { journey: AnnotatedJourney; date: string; preferences?: DoorPreferences }) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, DoorPoint>>({});
  const [draftOverrides, setDraftOverrides] = useState<Record<string, DoorPoint>>({});
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } });
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  // Do not send fare, availability, ticket data or shared URL parameters to the local router.
  const legs = journey.legs.map((l) => ({ mode: l.mode, from: l.from, to: l.to, trainNo: l.trainNo, trainName: l.trainName, depAbsMin: l.depAbsMin, arrAbsMin: l.arrAbsMin, boardingStation: l.boardingStation, deboardingStation: l.deboardingStation, isSameTrainSplit: l.isSameTrainSplit, source: l.source, isGap: l.isGap }));
  const body = { date, legs, preferences, overrides };
  const query = useQuery<DoorPlan>({
    queryKey: ["journey-door-details", body], enabled: visible, retry: false, staleTime: 5 * 60_000, gcTime: 10 * 60_000, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/journey/details", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Local details unavailable"); return data;
    },
  });
  const plan = query.data;
  return <section ref={container} className="mt-4 rounded-xl border border-teal-200 bg-teal-50/40 p-4" aria-label="Door-to-door journey details">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-bold text-teal-950">Your whole journey · door to door</h3>{plan && <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${plan.status === "infeasible" ? "bg-red-100 text-red-800" : plan.status === "planned" ? "bg-teal-100 text-teal-800" : "bg-amber-100 text-amber-900"}`}>{plan.status === "planned" ? "Local legs planned" : plan.status === "infeasible" ? "Connection does not fit" : "Some local legs need confirmation"}</span>}</div>
    <p className="mt-1 text-xs leading-5 text-slate-600">First mile → your services → transfers → last mile. Metro/bus options appear only where the free feed has coverage. Walking-only results do not mean public transport is unavailable.</p>
    {query.isPending && <p role="status" className="mt-3 text-xs text-slate-600">Finding local routes and access notes for this particular journey…</p>}
    {query.error && <p role="alert" className="mt-3 text-xs text-red-800">{query.error.message} <button type="button" onClick={() => void query.refetch()} className="underline">Retry</button></p>}
    {plan && <>
      <ol className="mt-4 space-y-3">{plan.connections.map((connection) => <li key={connection.id}>
        {connection.fromStopKey && <p className="my-3 border-l-2 border-slate-300 pl-3 text-xs font-medium text-slate-700">{journey.legs[Number(connection.fromStopKey.split("-")[0])]?.mode} · {journey.legs[Number(connection.fromStopKey.split("-")[0])]?.trainName} · {journey.legs[Number(connection.fromStopKey.split("-")[0])]?.from} → {journey.legs[Number(connection.fromStopKey.split("-")[0])]?.to}</p>}
        <div className={`rounded-lg border p-3 ${connection.status === "infeasible" ? "border-red-200 bg-red-50" : "border-slate-200 bg-white/80"}`}>
          <h4 className="text-xs font-bold">{connection.kind === "first-mile" ? "Leave your door" : connection.kind === "last-mile" ? "Reach your final destination" : "Make this connection"}</h4>
          <p className="mt-1 text-xs font-medium">{connection.from} → {connection.to}</p>
          {connection.earliestDeparture && <p className="mt-1 text-[11px] text-slate-600">Start after {time(connection.earliestDeparture)} IST</p>}
          {connection.arriveBy && <p className="text-[11px] text-slate-600">Arrive by {time(connection.arriveBy)} IST, before boarding allowance</p>}
          <p className="mt-2 text-xs leading-5 text-slate-600">{connection.message}</p>
          <div className="mt-2 space-y-2">{connection.routes.map((route, n) => <RouteOption key={n} route={route} />)}</div>
        </div>
      </li>)}</ol>
      <div className="mt-4 space-y-3">{plan.stops.filter((stop, i, all) => all.findIndex((s) => s.label === stop.label) === i).map((stop) => <div key={stop.key} className="border-t border-teal-100 pt-3">
        <p className="text-xs font-semibold">At {stop.label}</p>
        {stop.precision === "unknown" && <p className="mt-1 text-xs text-amber-800">Exact boarding / alighting point missing. The city is not used as a substitute.</p>}
        <button type="button" onClick={() => setEditing(editing === stop.key ? null : stop.key)} className="mt-1 text-xs text-teal-800 underline">{stop.precision === "unknown" ? "Choose exact stop / terminal" : "Refine station entrance or stop"}</button>
        {editing === stop.key && <div className="mt-2 space-y-2"><DoorPointInput label="Exact point from your ticket or map" value={draftOverrides[stop.key]} onChange={(point) => setDraftOverrides((prev) => { const next = { ...prev }; if (point) next[stop.key] = point; else delete next[stop.key]; return next; })} /><button type="button" disabled={!draftOverrides[stop.key]} onClick={() => { setOverrides((prev) => ({ ...prev, [stop.key]: draftOverrides[stop.key] })); setEditing(null); }} className="rounded-lg bg-teal-800 px-3 py-2 text-xs text-white disabled:opacity-50">Recalculate this card</button></div>}
        {!stop.evidence.length && <p className="mt-1 text-[11px] text-slate-500">No verified document guidance indexed for this stop yet.</p>}
        {stop.evidence.map((e) => <details key={e.id} className="mt-2 rounded-lg bg-white p-2 text-xs"><summary className="cursor-pointer font-medium text-teal-900">{e.historical ? "Historical access note · reconfirm" : "Published access note"}{e.page ? ` · PDF page ${e.page}` : ""}</summary><blockquote className="mt-2 whitespace-pre-line leading-6">{e.text}</blockquote><p className="mt-2 text-[11px] text-slate-500">{e.note}</p><a href={e.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-teal-800 underline">{e.title}</a></details>)}
      </div>)}</div>
      <p className="mt-4 text-[11px] leading-5 text-slate-500">{plan.notice}</p>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className="mt-2 text-xs text-teal-800 underline">{query.isFetching ? "Refreshing…" : "Refresh local routes"}</button>
    </>}
  </section>;
}
