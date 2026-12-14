import type { DoorPoint, LocalRoute } from "./types";

export interface BusFeed {
  id?: string;
  region?: string;
  accuracy?: string;
  license?: string;
  licenseUrl?: string;
  note?: string;
  validFrom?: string;
  validUntil?: string;
  sha256?: string;
  source: string;
  publisher: string;
  retrievedAt: string;
  stops: Record<
    string,
    {
      name: string;
      lat: number;
      lon: number;
      parent?: string;
      wheelchair?: string;
      platform?: string;
    }
  >;
  patterns: {
    line: string;
    headsign: string;
    routeId?: string;
    mode?: string;
    wheelchair?: string;
    stops: [string, number, number, string?, string?][];
    departures: [number, string, string?][];
  }[];
  calendar: Record<string, string>[];
  exceptions: { service_id: string; date: string; exception_type: string }[];
  transfers?: Record<string, string>[];
}
export function distance(
  a: Pick<DoorPoint, "lat" | "lon">,
  b: Pick<DoorPoint, "lat" | "lon">,
) {
  const rad = Math.PI / 180,
    dLat = (b.lat - a.lat) * rad,
    dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function active(feed: BusFeed, date: string): Set<string> {
  const day = date.replaceAll("-", ""),
    weekday = [
      "sunday",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
    ][new Date(`${date}T12:00:00Z`).getUTCDay()];
  const ids = new Set(
    feed.calendar
      .filter(
        (c) => c.start_date <= day && c.end_date >= day && c[weekday] === "1",
      )
      .map((c) => c.service_id),
  );
  for (const e of feed.exceptions.filter((e) => e.date === day)) {
    if (e.exception_type === "1") ids.add(e.service_id);
    else ids.delete(e.service_id);
  }
  return ids;
}

/** Direct local buses plus explicitly estimated short approaches; no invented transfer services. */
export function localBusRoutes(
  feed: BusFeed,
  from: DoorPoint,
  to: DoorPoint,
  time: string,
  arriveBy: boolean,
): LocalRoute[] {
  if (distance(from, to) > 80_000) return [];
  const nearby = (point: DoorPoint) =>
    new Map(
      Object.entries(feed.stops)
        .map(([id, stop]) => [id, distance(point, stop)] as const)
        .filter(([, d]) => d <= 700)
        .sort((a, b) => a[1] - b[1])
        .slice(0, 8),
    );
  const origins = nearby(from),
    destinations = nearby(to);
  if (!origins.size || !destinations.size) return [];
  const anchor = Date.parse(time);
  const istDate = new Date(anchor + 330 * 60000).toISOString().slice(0, 10);
  const results: LocalRoute[] = [];
  // Previous service day matters for GTFS times such as 25:10:00.
  for (const dayOffset of [-1, 0, 1]) {
    const date = new Date(
      Date.parse(`${istDate}T12:00:00Z`) + dayOffset * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    const midnight = Date.parse(`${date}T00:00:00+05:30`),
      services = active(feed, date);
    for (const pattern of feed.patterns) {
      for (let i = 0; i < pattern.stops.length - 1; i++) {
        const start = pattern.stops[i];
        if (!origins.has(start[0])) continue;
        for (let j = i + 1; j < pattern.stops.length; j++) {
          const end = pattern.stops[j];
          if (!destinations.has(end[0])) continue;
          // 35% detour allowance is an estimate, never street-network geometry.
          const accessM = origins.get(start[0])! * 1.35,
            egressM = destinations.get(end[0])! * 1.35;
          const access = Math.ceil(accessM / 1.1) * 1000,
            egress = Math.ceil(egressM / 1.1) * 1000;
          const eligible = pattern.departures.filter(
            ([base, service]) =>
              services.has(service) &&
              (arriveBy
                ? midnight + (base + end[1]) * 1000 + egress <= anchor
                : midnight + (base + start[2]) * 1000 - access >= anchor),
          );
          const departure = arriveBy ? eligible.at(-1) : eligible[0];
          if (!departure) continue;
          const busDep = midnight + (departure[0] + start[2]) * 1000,
            busArr = midnight + (departure[0] + end[1]) * 1000;
          if (
            busArr <= busDep ||
            Math.abs((arriveBy ? busArr + egress : busDep - access) - anchor) >
              3 * 3600000
          )
            continue;
          const iso = (t: number) => new Date(t).toISOString();
          const walking = (
            a: string,
            b: string,
            start: number,
            end: number,
            metres: number,
          ) => ({
            mode: "WALK",
            from: a,
            to: b,
            departure: iso(start),
            arrival: iso(end),
            durationMin: Math.ceil((end - start) / 60000),
            distanceM: Math.round(metres),
            realtime: false,
            instructions: [
              "Walking approach estimate from distance, with a detour allowance. No street or indoor path verified; check access on your map.",
            ],
          });
          results.push({
            departure: iso(busDep - access),
            arrival: iso(busArr + egress),
            durationMin: Math.ceil((busArr + egress - busDep + access) / 60000),
            provider: `${feed.publisher} · schedule downloaded ${feed.retrievedAt.slice(0, 10)}`,
            attributionUrl: feed.source,
            steps: [
              walking(
                from.label,
                feed.stops[start[0]].name,
                busDep - access,
                busDep,
                accessM,
              ),
              {
                mode: "BUS",
                line: pattern.line,
                headsign: pattern.headsign,
                from: feed.stops[start[0]].name,
                to: feed.stops[end[0]].name,
                departure: iso(busDep),
                arrival: iso(busArr),
                durationMin: Math.ceil((busArr - busDep) / 60000),
                realtime: false,
                instructions: [
                  "Published GTFS schedule only. Confirm operating service and stop times with DTC / DIMTS; no live bus position is connected.",
                ],
              },
              walking(
                feed.stops[end[0]].name,
                to.label,
                busArr,
                busArr + egress,
                egressM,
              ),
            ],
          });
        }
      }
    }
  }
  return results
    .sort((a, b) =>
      arriveBy
        ? Date.parse(b.departure) - Date.parse(a.departure)
        : Date.parse(a.arrival) - Date.parse(b.arrival),
    )
    .filter(
      (r, i, all) =>
        all.findIndex((s) => s.steps[1].line === r.steps[1].line) === i,
    )
    .slice(0, 2);
}
