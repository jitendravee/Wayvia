import type {
  DoorPoint,
  DoorRequest,
  DoorStop,
  DoorPlan,
  LocalConnection,
  LocalRoute,
} from "./types";

export const atMinute = (date: string, min: number) =>
  new Date(Date.parse(`${date}T00:00:00+05:30`) + min * 60_000).toISOString();

export interface PlannerDeps {
  resolveStop: (
    leg: DoorRequest["legs"][number],
    side: "from" | "to",
    key: string,
    override?: DoorPoint,
  ) => Promise<DoorStop>;
  route: (
    from: DoorPoint,
    to: DoorPoint,
    time: string,
    arriveBy: boolean,
  ) => Promise<LocalRoute[]>;
  now?: () => Date;
}

/** Local segments supplement, never masquerade as, confirmed intercity tickets. */
export async function planDoorJourney(
  input: DoorRequest,
  deps: PlannerDeps,
): Promise<DoorPlan> {
  const { legs, date, preferences: prefs } = input;
  const stops = await Promise.all(
    legs.flatMap((leg, i) =>
      (["from", "to"] as const).map((side) =>
        deps.resolveStop(
          leg,
          side,
          `${i}-${side}`,
          input.overrides?.[`${i}-${side}`],
        ),
      ),
    ),
  );
  const connections: LocalConnection[] = [];
  const buffer = prefs.boardingBufferMin;
  const exitBuffer = 10; // Planning allowance, not a measured indoor traversal time.
  const now = (deps.now?.() ?? new Date()).getTime();
  const unverified = legs.some((leg) => leg.source === "mock" || leg.isGap);
  async function connect(
    kind: LocalConnection["kind"],
    from: DoorPoint | undefined,
    to: DoorPoint | undefined,
    fromLabel: string,
    toLabel: string,
    earliest?: string,
    deadline?: string,
    fromStop?: DoorStop,
    toStop?: DoorStop,
  ) {
    const entry: LocalConnection = {
      id: `${kind}-${connections.length}`,
      kind,
      from: fromLabel,
      to: toLabel,
      fromStopKey: fromStop?.key,
      toStopKey: toStop?.key,
      earliestDeparture: earliest,
      arriveBy: deadline,
      routes: [],
      evidence: [],
      status: "unresolved",
      message: "",
    };
    if (unverified)
      entry.message =
        "This candidate contains a placeholder or estimated intercity leg. Select real services before relying on local connection timings.";
    else if (!from || !to)
      entry.message =
        "Choose an exact start/end point above, or confirm the missing bus stop / airport terminal below. City centres are not boarding points.";
    else if (deadline && Date.parse(deadline) <= now) {
      entry.status = "infeasible";
      entry.message =
        "The boarding deadline has passed. Search again for a later service.";
    } else if (
      earliest &&
      deadline &&
      Date.parse(earliest) >= Date.parse(deadline)
    ) {
      entry.status = "infeasible";
      entry.message = "Not enough time after exit and boarding allowances.";
    } else {
      try {
        const routes = await deps.route(
          from,
          to,
          earliest ?? deadline!,
          !earliest,
        );
        entry.routes = routes.filter(
          (r) =>
            Number.isFinite(Date.parse(r.departure)) &&
            Number.isFinite(Date.parse(r.arrival)) &&
            Date.parse(r.arrival) >= Date.parse(r.departure),
        );
        const feasible = entry.routes.filter(
          (r) =>
            (!deadline || Date.parse(r.arrival) <= Date.parse(deadline)) &&
            (!earliest || Date.parse(r.departure) >= Date.parse(earliest)) &&
            Date.parse(r.departure) >= now,
        );
        if (feasible.length) {
          entry.routes = feasible;
          entry.status = "planned";
          entry.message =
            "Time-based route estimate. Check the dated service details and allow for disruption.";
        } else if (entry.routes.length) {
          entry.status = "infeasible";
          entry.message =
            "Returned local routes do not fit the connection window. Do not rely on this connection.";
        } else {
          entry.status = "unavailable";
          entry.message =
            "No local route returned for these points and this date. This does not mean no metro or bus exists; feed coverage may be missing.";
        }
      } catch {
        entry.status = "unavailable";
        entry.message =
          "The free local router is unavailable or its request budget was reached. No travel time has been invented.";
      }
    }
    connections.push(entry);
  }
  if (prefs.includeFirstMile !== false) {
    const stop = stops[0];
    await connect(
      "first-mile",
      prefs.origin,
      stop.point,
      prefs.origin?.label || "Your starting address",
      stop.label,
      undefined,
      atMinute(date, legs[0].depAbsMin - buffer),
      undefined,
      stop,
    );
    if (prefs.departureTime) {
      const earliest = Date.parse(`${date}T${prefs.departureTime}:00+05:30`),
        first = connections.at(-1)!;
      const feasible = first.routes.filter(
        (r) => Date.parse(r.departure) >= earliest,
      );
      if (first.status === "planned" && !feasible.length) {
        first.status = "infeasible";
        first.message =
          "Local access would require leaving before your chosen departure time.";
      } else if (feasible.length) first.routes = feasible;
    }
  }
  for (let i = 0; i < legs.length - 1; i++) {
    const prev = legs[i],
      next = legs[i + 1],
      from = stops[i * 2 + 1],
      to = stops[(i + 1) * 2];
    const actualArrival = prev.deboardingStation || prev.to,
      actualBoard = next.boardingStation || next.from;
    if (
      !unverified &&
      prev.mode === "train" &&
      next.mode === "train" &&
      actualArrival.toUpperCase() === actualBoard.toUpperCase() &&
      !input.overrides?.[from.key] &&
      !input.overrides?.[to.key]
    ) {
      const stay = !!next.isSameTrainSplit && prev.trainNo === next.trainNo;
      const enough =
        stay || next.depAbsMin - prev.arrAbsMin >= exitBuffer + buffer;
      connections.push({
        id: `transfer-${i}`,
        kind: "transfer",
        from: from.label,
        to: to.label,
        fromStopKey: from.key,
        toStopKey: to.key,
        status: stay ? "stay-on-board" : enough ? "same-station" : "infeasible",
        message: stay
          ? "Stay on the same train for this ticket split. No local transfer is needed."
          : enough
            ? "Change trains within this station. Platform-to-platform path is not verified; follow station displays and allow time for bridges, stairs, and queues."
            : "The same-station change is shorter than your exit and boarding allowances.",
        earliestDeparture: atMinute(date, prev.arrAbsMin + exitBuffer),
        arriveBy: atMinute(date, next.depAbsMin - buffer),
        routes: [],
        evidence: [],
      });
    } else
      await connect(
        "transfer",
        from.point,
        to.point,
        from.label,
        to.label,
        atMinute(date, prev.arrAbsMin + exitBuffer),
        atMinute(date, next.depAbsMin - buffer),
        from,
        to,
      );
  }
  if (prefs.includeLastMile !== false) {
    const stop = stops[stops.length - 1];
    await connect(
      "last-mile",
      stop.point,
      prefs.destination,
      stop.label,
      prefs.destination?.label || "Your final address",
      atMinute(date, legs[legs.length - 1].arrAbsMin + exitBuffer),
      undefined,
      stop,
    );
  }
  return {
    connections,
    stops,
    status: connections.some((c) => c.status === "infeasible")
      ? "infeasible"
      : connections.every((c) =>
            ["planned", "same-station", "stay-on-board"].includes(c.status),
          )
        ? "planned"
        : "partial",
    generatedAt: new Date().toISOString(),
    boardingBufferMin: buffer,
    notice: `Local times are estimates; station positions do not identify an entrance or platform. Includes a 10-minute exit allowance and your ${buffer}-minute boarding allowance. Intercity fare excludes local travel; fares, auto availability, and indoor platform paths are unverified.`,
  };
}
