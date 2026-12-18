import type { AnnotatedJourney, AnnotatedLeg } from "../../app/types";
import { getStationCoord } from "../geo";
import { dateAtOffset } from "./service-date";

export function serviceEndpoint(leg: AnnotatedLeg, side: "from" | "to") {
  const code =
    side === "from"
      ? leg.boardingStation || leg.from
      : leg.deboardingStation || leg.to;
  const supplied = side === "from" ? leg.boardingPoint : leg.alightingPoint;
  if (supplied?.label) return supplied.label;
  const name = leg.mode === "train" ? getStationCoord(code)?.name : undefined;
  return name && name.toUpperCase() !== code.toUpperCase()
    ? `${name} (${code})`
    : code;
}

export function journeyLegDetails(
  journey: AnnotatedJourney,
  searchDate?: string,
) {
  return journey.legs.map((leg, i) => {
    const next = journey.legs[i + 1];
    const sameTrain =
      !!next &&
      leg.mode === "train" &&
      next.mode === "train" &&
      !!next.isSameTrainSplit &&
      next.trainNo === leg.trainNo &&
      (leg.deboardingStation || leg.to) === (next.boardingStation || next.from);
    return {
      leg,
      from: serviceEndpoint(leg, "from"),
      to: serviceEndpoint(leg, "to"),
      departure: leg.departure.replace(".", ":"),
      arrival: leg.arrival.replace(".", ":"),
      fromDate: searchDate
        ? dateAtOffset(searchDate, Math.floor(leg.depAbsMin / 1440))
        : undefined,
      toDate: searchDate
        ? dateAtOffset(searchDate, Math.floor(leg.arrAbsMin / 1440))
        : undefined,
      transfer: next
        ? {
            minutes: next.depAbsMin - leg.arrAbsMin,
            sameTrain,
            from: serviceEndpoint(leg, "to"),
            to: serviceEndpoint(next, "from"),
            sameStop:
              leg.mode === "train" &&
              next.mode === "train" &&
              (leg.deboardingStation || leg.to) ===
                (next.boardingStation || next.from),
          }
        : undefined,
    };
  });
}
/** A partial first-mile plan must not replace the departure time of an intercity
 * duration. Both endpoints are required before presenting door-to-door timing. */
export function journeyCardTiming(
  journey: AnnotatedJourney,
  searchDate?: string,
) {
  const first = journey.legs[0],
    last = journey.legs.at(-1)!;
  const isDoorToDoor =
    Number.isFinite(journey.doorDurationMin) &&
    !!journey.doorDeparture &&
    !!journey.doorArrival;
  const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const date = (iso: string) =>
    new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10);
  const fromDate = isDoorToDoor
    ? date(journey.doorDeparture!)
    : searchDate
      ? dateAtOffset(searchDate, Math.floor(first.depAbsMin / 1440))
      : undefined;
  const toDate = isDoorToDoor
    ? date(journey.doorArrival!)
    : searchDate
      ? dateAtOffset(searchDate, Math.floor(last.arrAbsMin / 1440))
      : undefined;
  return {
    isDoorToDoor,
    departure: isDoorToDoor
      ? clock(journey.doorDeparture!)
      : first.departure.replace(".", ":"),
    arrival: isDoorToDoor
      ? clock(journey.doorArrival!)
      : last.arrival.replace(".", ":"),
    durationMin: isDoorToDoor
      ? journey.doorDurationMin!
      : journey.totalDurationMin,
    fromDate,
    toDate,
    dayChange:
      fromDate && toDate
        ? Math.round((Date.parse(toDate) - Date.parse(fromDate)) / 86400000)
        : Math.floor(last.arrAbsMin / 1440),
  };
}
