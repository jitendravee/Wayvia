"use client";
import { ensureSession } from "@/lib/query/plannedJourney";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  Navigation,
  RefreshCw,
  Ticket,
  AlertTriangle,
} from "lucide-react";
import type { ActiveTrip } from "@/lib/trips/types";
import { serviceKey } from "@/lib/trips/types";
import type { Stored } from "@/lib/platform/store";
import TripTools from "./TripTools";
import DoorPointInput from "./DoorPointInput";
import type { DoorPoint } from "@/lib/door-to-door/types";
const time = (date: string, minute: number) =>
  new Date(
    Date.parse(date + "T00:00:00+05:30") + minute * 60000,
  ).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
export default function ActiveTrips() {
  const [open, setOpen] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [position, setPosition] = useState<DoorPoint>();
  const [delay, setDelay] = useState(15);
  const query = useQuery<{ trips: Stored<ActiveTrip>[] }>({
    queryKey: ["active-trips"],
    queryFn: async () => {
      await ensureSession();
      const r = await fetch("/api/v1/trips");
      if (!r.ok) throw new Error("Saved trips unavailable");
      return r.json();
    },
    refetchInterval: 20000,
    refetchOnWindowFocus: true,
  });
  async function act(
    trip: Stored<ActiveTrip>,
    action: string,
    extra: Record<string, unknown> = {},
  ) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(`/api/v1/trips/${trip.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: trip.version, action, ...extra }),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Trip could not be updated");
      await query.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Trip update failed");
    } finally {
      setBusy(false);
    }
  }
  const trips = query.data?.trips || [];
  if (!trips.length) return null;
  return (
    <section className="mb-8" aria-label="Your saved journeys">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Navigation size={16} className="text-violet" />
          Your journeys
        </h2>
        <span className="text-xs text-slate-600">
          Saved privately in this browser session
        </span>
      </div>
      <div className="space-y-3">
        {trips.map((record) => {
          const trip = record.value,
            j = trip.revisions.at(-1)!.journey,
            current = j.legs[trip.currentLeg],
            expanded = open === record.id;
          const nextService = j.legs[trip.currentLeg + 1],
            sameTrain =
              !!current &&
              !!nextService?.isSameTrainSplit &&
              nextService.trainNo === current.trainNo &&
              (current.deboardingStation || current.to) ===
                (nextService.boardingStation || nextService.from);
          const revision = trip.revisions.at(-1)!,
            localIndex = trip.currentLeg - (revision.startLegIndex || 0);
          const connection =
            trip.currentLeg >= j.legs.length
              ? j.doorPlan?.connections.find((c) => c.kind === "last-mile")
              : localIndex === 0
                ? j.doorPlan?.connections.find((c) => c.kind === "first-mile")
                : j.doorPlan?.connections.find(
                    (c) =>
                      c.kind === "transfer" &&
                      c.fromStopKey === `${localIndex - 1}-to`,
                  );
          const localKey = `${revision.id}:${connection?.id}`,
            localStep =
              connection?.routes[0]?.steps[trip.localProgress?.[localKey] || 0];
          return (
            <article
              key={record.id}
              className="overflow-hidden rounded-2xl border border-violet-200 bg-white"
            >
              <button
                type="button"
                onClick={() => setOpen(expanded ? null : record.id)}
                aria-expanded={expanded}
                className="flex w-full flex-wrap items-center justify-between gap-3 p-5 text-left"
              >
                <span className="flex items-center gap-3">
                  <span className="rounded-xl bg-violet-50 p-2 text-violet">
                    <Navigation size={18} />
                  </span>
                  <span>
                    <span className="block text-sm font-bold">
                      {trip.input.from} → {trip.input.to}
                    </span>
                    <span className="mt-1 block text-xs text-slate-600">
                      {trip.input.date} · {j.legs.length} service
                      {j.legs.length === 1 ? "" : "s"}
                    </span>
                  </span>
                </span>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                  {trip.state.replaceAll("_", " ")}
                </span>
              </button>
              {expanded && (
                <div className="border-t border-slate-100 p-5">
                  <div className="rounded-xl bg-violet-50 p-4">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-violet">
                      Your next step
                    </p>
                    <p className="mt-2 text-sm font-semibold text-slate-900">
                      {trip.state === "completed"
                        ? "Journey complete"
                        : trip.state === "disrupted"
                          ? "Review alternatives from your current stage"
                          : trip.onboard
                            ? `Stay on ${current?.trainName}; confirm when you alight`
                            : localStep
                              ? `${localStep.mode === "WALK" ? "Walk" : localStep.mode.replaceAll("_", " ")}${localStep.line ? ` ${localStep.line}` : ""} to ${localStep.to}`
                              : current
                                ? `Prepare for ${current.trainName} from ${current.boardingStation || current.from}`
                                : "Continue to your final destination, then confirm arrival"}
                    </p>
                    {current && (
                      <p className="mt-1 text-xs text-slate-600">
                        Scheduled departure{" "}
                        {time(trip.input.date, current.depAbsMin)} IST
                      </p>
                    )}
                  </div>
                  {localStep && !trip.onboard && trip.state !== "completed" && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs leading-5 text-slate-600">
                        {localStep.from} → {localStep.to} ·{" "}
                        {localStep.durationMin} min ·{" "}
                        {localStep.realtime
                          ? "Provider prediction"
                          : "Scheduled / estimated"}
                      </p>
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() => void act(record, "advance-local")}
                        className="wayvaya-button-secondary mt-3"
                      >
                        I completed this local step
                      </button>
                    </div>
                  )}
                  <ol className="mt-4 space-y-3">
                    {j.legs.map((leg, i) => (
                      <li
                        key={`${serviceKey(leg)}:${i}`}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3"
                      >
                        <div>
                          <p className="text-xs font-bold">
                            {i + 1}. {leg.trainName} · {leg.trainNo}
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            {leg.boardingStation || leg.from} →{" "}
                            {leg.deboardingStation || leg.to}
                          </p>
                        </div>
                        {trip.tickets[serviceKey(leg)] ? (
                          <span className="flex items-center gap-1 text-xs text-emerald-800">
                            <Check size={13} />
                            Ticket confirmed by you
                          </span>
                        ) : (
                          <button
                            disabled={busy || trip.state === "completed"}
                            type="button"
                            onClick={() =>
                              void act(record, "confirm-ticket", {
                                legIndex: i,
                              })
                            }
                            className="wayvaya-button-secondary"
                          >
                            <Ticket size={13} />I have this ticket
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                  <p className="mt-3 text-xs leading-5 text-slate-600">
                    Booking happens on the provider website. Confirm tickets
                    here after purchasing; Wayvaya has not independently
                    verified them.
                  </p>
                  {trip.state !== "completed" && (
                    <div className="mt-5 flex flex-wrap gap-2">
                      {current && !trip.onboard && (
                        <button
                          disabled={busy}
                          onClick={() => void act(record, "board")}
                          type="button"
                          className="wayvaya-button-primary"
                        >
                          I boarded <ArrowRight size={14} />
                        </button>
                      )}
                      {trip.onboard && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void act(
                              record,
                              sameTrain ? "continue-split" : "alight",
                            )
                          }
                          type="button"
                          className="wayvaya-button-primary"
                        >
                          {sameTrain
                            ? "Continue on this train · next ticket"
                            : "I have alighted"}{" "}
                          <Check size={14} />
                        </button>
                      )}
                      {!current && (
                        <button
                          disabled={busy}
                          onClick={() => void act(record, "complete")}
                          type="button"
                          className="wayvaya-button-primary"
                        >
                          I reached my destination
                        </button>
                      )}
                      {current && !trip.onboard && (
                        <button
                          disabled={busy}
                          onClick={() => void act(record, "missed")}
                          type="button"
                          className="wayvaya-button-secondary"
                        >
                          I missed this service
                        </button>
                      )}
                      {current && !trip.onboard && (
                        <button
                          disabled={busy}
                          onClick={() => void act(record, "replan")}
                          type="button"
                          className="wayvaya-button-secondary"
                        >
                          <RefreshCw size={13} />
                          {busy ? "Updating…" : "Find alternatives"}
                        </button>
                      )}
                    </div>
                  )}
                  {current && trip.state !== "completed" && (
                    <details className="mt-4 rounded-xl border border-slate-200 p-3">
                      <summary className="cursor-pointer text-xs font-semibold">
                        Update your location or report a delay
                      </summary>
                      <div className="mt-3">
                        <DoorPointInput
                          label="Your confirmed current position"
                          value={position}
                          onChange={setPosition}
                        />
                        <button
                          disabled={busy || !position}
                          type="button"
                          onClick={() =>
                            void act(record, "position", { point: position })
                          }
                          className="wayvaya-button-secondary mt-3"
                        >
                          Use this position
                        </button>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <label className="text-xs">
                            Reported delay{" "}
                            <input
                              aria-label="Reported delay in minutes"
                              type="number"
                              min={0}
                              max={1440}
                              value={delay}
                              onChange={(e) => setDelay(Number(e.target.value))}
                              className="ml-2 w-20 rounded-lg border border-slate-300 p-2"
                            />{" "}
                            min
                          </label>
                          <button
                            disabled={busy}
                            type="button"
                            onClick={() =>
                              void act(record, "report-delay", {
                                delayMin: delay,
                              })
                            }
                            className="wayvaya-button-secondary"
                          >
                            Report delay
                          </button>
                        </div>
                      </div>
                    </details>
                  )}
                  {trip.proposal && (
                    <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4">
                      <p className="flex items-center gap-2 text-sm font-bold text-amber-950">
                        <AlertTriangle size={16} />
                        Review your alternative
                      </p>
                      <p className="mt-2 text-xs leading-5 text-amber-950">
                        {trip.proposal.reason}
                      </p>
                      <ol className="my-3 space-y-2">
                        {trip.proposal.journey.legs
                          .slice(trip.currentLeg)
                          .map((l, i) => (
                            <li key={i} className="text-xs">
                              {l.trainName} · {l.from} → {l.to} ·{" "}
                              {time(trip.input.date, l.depAbsMin)}
                              {!trip.tickets[serviceKey(l)] && (
                                <strong className="ml-2">
                                  New ticket needed
                                </strong>
                              )}
                            </li>
                          ))}
                      </ol>
                      <p className="text-xs text-amber-950">
                        Local access:{" "}
                        {trip.proposal.journey.connectionSupport ||
                          "needs checking"}
                        . Check the connection details before accepting.
                      </p>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() =>
                            void act(record, "accept-replan", {
                              proposalId: trip.proposal!.id,
                            })
                          }
                          className="wayvaya-button-primary"
                        >
                          Accept revised journey
                        </button>
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => void act(record, "dismiss-replan")}
                          className="wayvaya-button-secondary"
                        >
                          Keep current journey
                        </button>
                      </div>
                    </div>
                  )}
                  {trip.observations.map((o, i) => (
                    <p
                      key={i}
                      className="mt-3 text-xs leading-5 text-slate-600"
                    >
                      {o.message} · fetched{" "}
                      {new Date(o.fetchedAt).toLocaleTimeString("en-IN")}
                    </p>
                  ))}
                  <TripTools record={record} />
                  <details className="mt-4">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-600">
                      Trip history · {trip.revisions.length} itinerary revision
                      {trip.revisions.length === 1 ? "" : "s"}
                    </summary>
                    <ol className="mt-2 space-y-2">
                      {trip.events
                        .slice(-8)
                        .reverse()
                        .map((e) => (
                          <li
                            key={e.id}
                            className="text-xs leading-5 text-slate-600"
                          >
                            {e.message}
                          </li>
                        ))}
                    </ol>
                  </details>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}
    </section>
  );
}
