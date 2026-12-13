import { active, distance, type BusFeed } from "./gtfs";
import type { DoorPoint, LocalRoute, LocalStep } from "./types";

type Label = {
  time: number;
  steps: LocalStep[];
  rides: number;
  walked: number;
  firstDeparture: number;
};
const iso = (time: number) => new Date(time).toISOString();
const walk = (
  from: string,
  to: string,
  start: number,
  metres: number,
): LocalStep => ({
  mode: "WALK",
  from,
  to,
  departure: iso(start),
  arrival: iso(start + Math.ceil(metres / 1.1) * 1000),
  durationMin: Math.ceil(metres / 66),
  distanceM: Math.round(metres),
  realtime: false,
  instructions: [
    "Distance-based approach estimate with a detour allowance. Verify street access; this is not a mapped pedestrian or indoor path.",
  ],
});

/** Bounded round-based timetable search. Real services only; access walks remain explicit estimates. */
export function regionalRoutes(
  feed: BusFeed,
  from: DoorPoint,
  to: DoorPoint,
  time: string,
  arriveBy: boolean,
  options: {
    maxWalkM?: number;
    wheelchair?: boolean;
    maxTransfers?: number;
  } = {},
): LocalRoute[] {
  const anchor = Date.parse(time);
  if (!Number.isFinite(anchor) || distance(from, to) > 100_000) return [];
  const maxWalk = options.maxWalkM ?? 1400;
  const nearby = (point: DoorPoint) =>
    Object.entries(feed.stops)
      .map(([id, stop]) => ({ id, stop, metres: distance(point, stop) * 1.35 }))
      .filter(
        (s) =>
          s.metres <= Math.min(700, maxWalk) &&
          (!options.wheelchair || s.stop.wheelchair === "1"),
      )
      .sort((a, b) => a.metres - b.metres)
      .slice(0, 8);
  const starts = nearby(from),
    ends = nearby(to);
  if (!starts.length || !ends.length) return [];
  // An arrive-by search reverses the timetable, not the passenger's final instructions.
  const reverse = arriveBy;
  const originStops = reverse ? ends : starts,
    destinationStops = reverse ? starts : ends;
  const sign = reverse ? -1 : 1;
  const serviceDate = new Date(anchor + 330 * 60000).toISOString().slice(0, 10);
  let labels = new Map<string, Label>();
  for (const s of originStops) {
    const duration = Math.ceil(s.metres / 1.1) * 1000;
    const step = reverse
      ? walk(s.stop.name, to.label, anchor - duration, s.metres)
      : walk(from.label, s.stop.name, anchor, s.metres);
    labels.set(s.id, {
      time: anchor + sign * duration,
      steps: [step],
      rides: 0,
      walked: s.metres,
      firstDeparture: anchor,
    });
  }
  const results: Label[] = [];
  const days = [-1, 0, 1].map((offset) => {
    const date = new Date(
      Date.parse(serviceDate + "T12:00:00Z") + offset * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    return {
      midnight: Date.parse(date + "T00:00:00+05:30"),
      services: active(feed, date),
    };
  });
  const better = (a: number, b: number) => (reverse ? a > b : a < b);
  for (
    let round = 0;
    round <= Math.min(options.maxTransfers ?? 2, 3);
    round++
  ) {
    const next = new Map<string, Label>();
    for (const pattern of feed.patterns) {
      if (options.wheelchair && pattern.wheelchair !== "1") continue;
      const indices = pattern.stops.map((_, i) => i);
      if (reverse) indices.reverse();
      for (const i of indices) {
        const entry = pattern.stops[i],
          label = labels.get(entry[0]);
        if (
          !label ||
          (!reverse && entry[3] && entry[3] !== "0") ||
          (reverse && entry[4] && entry[4] !== "0")
        )
          continue;
        let transferAllowance = round ? 3 * 60000 : 0;
        let chosen:
          | { base: number; midnight: number; tid?: string; board: number }
          | undefined;
        for (const d of days) {
          for (const [base, service, tid] of pattern.departures) {
            if (!d.services.has(service)) continue;
            const prior = reverse
              ? label.steps.find((s) => s.mode !== "WALK")
              : [...label.steps].reverse().find((s) => s.mode !== "WALK");
            const fromStop = reverse ? entry[0] : prior?.toStopId,
              toStop = reverse ? prior?.fromStopId : entry[0];
            const fromTrip = reverse ? tid : prior?.tripId,
              toTrip = reverse ? prior?.tripId : tid;
            const fromRoute = reverse ? pattern.routeId : prior?.routeId,
              toRoute = reverse ? prior?.routeId : pattern.routeId;
            const rules = prior
              ? (feed.transfers || []).filter(
                  (r) =>
                    r.from_stop_id === fromStop &&
                    r.to_stop_id === toStop &&
                    (!r.from_trip_id || r.from_trip_id === fromTrip) &&
                    (!r.to_trip_id || r.to_trip_id === toTrip) &&
                    (!r.from_route_id || r.from_route_id === fromRoute) &&
                    (!r.to_route_id || r.to_route_id === toRoute),
                )
              : [];
            if (rules.some((r) => r.transfer_type === "3")) continue;
            transferAllowance = Math.max(
              transferAllowance,
              ...rules.map((r) => Number(r.min_transfer_time || 0) * 1000),
            );
            const board = d.midnight + (base + entry[reverse ? 1 : 2]) * 1000;
            if (
              sign * (board - label.time) < transferAllowance ||
              Math.abs(board - anchor) > 4 * 3600000
            )
              continue;
            if (!chosen || better(board, chosen.board))
              chosen = { base, midnight: d.midnight, tid, board };
          }
        }
        if (!chosen) continue;
        for (const j of indices) {
          if ((!reverse && j <= i) || (reverse && j >= i)) continue;
          const exit = pattern.stops[j];
          if (
            (!reverse && exit[4] && exit[4] !== "0") ||
            (reverse && exit[3] && exit[3] !== "0")
          )
            continue;
          const end =
            chosen.midnight + (chosen.base + exit[reverse ? 2 : 1]) * 1000;
          if (Math.abs(end - anchor) > 4 * 3600000 || !better(label.time, end))
            continue;
          const physicalFrom = reverse ? exit : entry,
            physicalTo = reverse ? entry : exit;
          const dep = reverse ? end : chosen.board,
            arr = reverse ? chosen.board : end;
          if (arr <= dep) continue;
          const step: LocalStep = {
            mode: pattern.mode || "BUS",
            from: feed.stops[physicalFrom[0]].name,
            to: feed.stops[physicalTo[0]].name,
            departure: iso(dep),
            arrival: iso(arr),
            durationMin: Math.ceil((arr - dep) / 60000),
            line: pattern.line,
            headsign: pattern.headsign,
            tripId: chosen.tid,
            routeId: pattern.routeId,
            fromStopId: physicalFrom[0],
            toStopId: physicalTo[0],
            sourceId: feed.id,
            realtime: false,
            instructions: [
              feed.accuracy === "approximate-stop-times"
                ? "Community timetable with approximate intermediate stop times. Confirm with the operator."
                : "Published schedule; no live vehicle prediction is connected.",
            ],
          };
          const candidate: Label = {
            time: end,
            steps: reverse ? [step, ...label.steps] : [...label.steps, step],
            rides: label.rides + 1,
            walked: label.walked,
            firstDeparture: reverse ? end : label.firstDeparture,
          };
          const old = next.get(exit[0]);
          if (!old || better(candidate.time, old.time))
            next.set(exit[0], candidate);
        }
      }
    }
    for (const end of destinationStops) {
      const label = next.get(end.id);
      if (!label || label.walked + end.metres > maxWalk) continue;
      const duration = Math.ceil(end.metres / 1.1) * 1000;
      const step = reverse
        ? walk(from.label, end.stop.name, label.time - duration, end.metres)
        : walk(end.stop.name, to.label, label.time, end.metres);
      results.push({
        ...label,
        time: label.time + sign * duration,
        walked: label.walked + end.metres,
        steps: reverse ? [step, ...label.steps] : [...label.steps, step],
      });
    }
    // Transfers use explicit GTFS rules or the exact same stop. Nearby stops are not silently interchangeable.
    const transferred = new Map(next);
    for (const rule of feed.transfers ?? []) {
      const fromId = reverse ? rule.to_stop_id : rule.from_stop_id,
        toId = reverse ? rule.from_stop_id : rule.to_stop_id;
      const label = next.get(fromId),
        target = feed.stops[toId];
      if (
        !label ||
        !target ||
        !feed.stops[fromId] ||
        rule.transfer_type === "3" ||
        rule.from_trip_id ||
        rule.to_trip_id ||
        rule.from_route_id ||
        rule.to_route_id
      )
        continue;
      const metres = distance(feed.stops[fromId], target) * 1.35;
      if (label.walked + metres > maxWalk) continue;
      const duration = Math.max(
        Math.ceil(metres / 1.1) * 1000,
        Number(rule.min_transfer_time || 0) * 1000,
      );
      const step = reverse
        ? walk(
            target.name,
            feed.stops[fromId].name,
            label.time - duration,
            metres,
          )
        : walk(feed.stops[fromId].name, target.name, label.time, metres);
      const t = label.time + sign * duration,
        old = transferred.get(toId);
      if (!old || better(t, old.time))
        transferred.set(toId, {
          ...label,
          time: t,
          walked: label.walked + metres,
          steps: reverse ? [step, ...label.steps] : [...label.steps, step],
        });
    }
    labels = transferred;
    if (!labels.size) break;
  }
  const seen = new Set<string>();
  return results
    .sort((a, b) => (reverse ? b.time - a.time : a.time - b.time))
    .filter((r) => {
      const k = r.steps
        .filter((s) => s.mode !== "WALK")
        .map((s) => `${s.line}:${s.from}:${s.to}`)
        .join("|");
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 3)
    .map((r) => {
      const steps = r.steps;
      // Depart just in time for the first scheduled leg rather than showing an artificial long wait at home.
      if (!reverse && steps.length > 1 && steps[0].mode === "WALK") {
        const end = Date.parse(steps[1].departure),
          duration =
            Date.parse(steps[0].arrival) - Date.parse(steps[0].departure);
        steps[0] = {
          ...steps[0],
          departure: iso(end - duration),
          arrival: iso(end),
        };
      }
      const departure = steps[0].departure,
        arrival = steps.at(-1)!.arrival;
      return {
        departure,
        arrival,
        durationMin: Math.ceil(
          (Date.parse(arrival) - Date.parse(departure)) / 60000,
        ),
        steps,
        provider: `${feed.publisher} · ${feed.accuracy || "published-schedule"}`,
        attributionUrl: feed.source,
        quality:
          feed.accuracy === "approximate-stop-times"
            ? "approximate-timetable"
            : "estimated-access",
      };
    });
}
