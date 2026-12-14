export function dateAtOffset(date: string, dayOffset: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + dayOffset * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function nextDepartureOffset(
  arrivalAbsMin: number,
  departureMin: number,
  buffer: number,
) {
  const earliest = arrivalAbsMin + buffer,
    day = Math.floor(earliest / 1440);
  return day + (day * 1440 + departureMin < earliest ? 1 : 0);
}
/** A conservative application window for a third-party availability key that omits its year. */
export function canLookupAvailability(
  date: string,
  depAbsMin: number,
  now = Date.now(),
) {
  const boarding = dateAtOffset(date, Math.floor(depAbsMin / 1440));
  const today = new Date(now + 330 * 60000).toISOString().slice(0, 10);
  const delta =
    (Date.parse(boarding + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) /
    86400000;
  return delta >= 0 && delta <= 30;
}
/** eRail's existing provider convention is Monday-first; dates are boarding dates. */
const dayIndices = new Map<string, number>();
export function shiftOperatingDays(mask: string, offset: number) {
  if (mask.length !== 7) return mask;
  const days = ((offset % 7) + 7) % 7;
  return Array.from({ length: 7 }, (_, i) => mask[(i - days + 7) % 7]).join("");
}
export function runsOnBoardingDate(
  runningDays: string,
  date: string,
  depAbsMin: number,
) {
  const offset = Math.floor(depAbsMin / 1440),
    key = `${date}:${offset}`;
  let index = dayIndices.get(key);
  if (index === undefined) {
    const boarding = dateAtOffset(date, offset);
    index = (new Date(boarding + "T12:00:00Z").getUTCDay() + 6) % 7;
    dayIndices.set(key, index);
    if (dayIndices.size > 1000) dayIndices.clear();
  }
  return runningDays.length === 7 && runningDays[index] === "1";
}

/** The planned boarding instant uses IST, independently of the server's time zone. */
export function isFutureDeparture(
  date: string,
  depAbsMin: number,
  now = Date.now(),
) {
  return Date.parse(date + "T00:00:00+05:30") + depAbsMin * 60000 > now;
}
