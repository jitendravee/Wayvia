import type { AnnotatedJourney } from "../../app/types";
import { dateAtOffset } from "./service-date";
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
