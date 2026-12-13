import type { DoorPoint, LocalRoute } from "./types";
import { readFile } from "node:fs/promises";
import path from "node:path";

const headers = {
  "User-Agent": "WayviaLocalPilot/0.1 (https://wayvia.xyz)",
  "X-Client-Id": "wayvia-local-pilot",
};
// A deliberately small prototype budget; no bulk prefetching or polling.
let nextRequest = 0;
let used = 0;
let budgetDay = "";
let queue: Promise<unknown> = Promise.resolve();
export async function politeFetch(url: URL): Promise<Response> {
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    return fetch(url, {
      headers,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
  const task = queue
    .catch(() => undefined)
    .then(async () => {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== budgetDay) {
        budgetDay = today;
        used = 0;
      }
      if (++used > 200)
        throw new Error("Prototype daily request limit reached");
      const delay = Math.max(0, nextRequest - Date.now());
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      nextRequest = Date.now() + 1100;
      return fetch(url, {
        headers,
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
    });
  queue = task;
  return task;
}

export async function findPlaces(
  query: string,
  stationOnly = false,
): Promise<DoorPoint[]> {
  const url = new URL(
    "/api/",
    process.env.PHOTON_URL || "https://photon.komoot.io",
  );
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "5");
  url.searchParams.set("lang", "en");
  if (stationOnly) url.searchParams.append("osm_tag", "railway:station");
  const response = await politeFetch(url);
  if (!response.ok) throw new Error("Place search unavailable");
  const data = await response.json();
  return (data.features ?? []).flatMap(
    (feature: {
      properties?: Record<string, unknown>;
      geometry?: { coordinates?: number[] };
    }) => {
      const p = feature.properties ?? {},
        coords = feature.geometry?.coordinates;
      if (
        !coords ||
        !Number.isFinite(coords[0]) ||
        !Number.isFinite(coords[1]) ||
        p.countrycode !== "IN"
      )
        return [];
      return [
        {
          label: [
            ...new Set(
              [p.name, p.housenumber, p.street, p.city, p.state].filter(
                Boolean,
              ),
            ),
          ].join(", "),
          lat: coords[1],
          lon: coords[0],
        },
      ];
    },
  );
}

interface MotisLeg {
  wheelchairAccessible?: "ACCESSIBLE" | "NOT_ACCESSIBLE";
  mode: string;
  from: { name: string };
  to: { name: string };
  routeShortName?: string;
  routeLongName?: string;
  headsign?: string;
  startTime: string;
  endTime: string;
  duration: number;
  distance?: number;
  realTime?: boolean;
  steps?: {
    relativeDirection?: string;
    streetName?: string;
    distance?: number;
  }[];
  legGeometry?: { points: string; precision?: number };
}
interface MotisRoute {
  startTime: string;
  endTime: string;
  duration: number;
  legs: MotisLeg[];
}

export function normalizeRoutes(data: {
  itineraries?: MotisRoute[];
  direct?: MotisRoute[];
}): LocalRoute[] {
  return [...(data.itineraries ?? []), ...(data.direct ?? [])]
    .slice(0, 3)
    .map((r) => ({
      departure: r.startTime,
      arrival: r.endTime,
      durationMin: Math.ceil(r.duration / 60),
      provider: "Transitous / OpenStreetMap",
      attributionUrl: "https://transitous.org/sources/",
      steps: r.legs.map((leg) => ({
        mode: leg.mode,
        from: leg.from.name,
        to: leg.to.name,
        line: leg.routeShortName || leg.routeLongName,
        headsign: leg.headsign,
        departure: leg.startTime,
        arrival: leg.endTime,
        durationMin: Math.ceil(leg.duration / 60),
        distanceM: leg.distance,
        realtime: leg.realTime === true,
        wheelchairAccessible:
          leg.wheelchairAccessible === "ACCESSIBLE"
            ? true
            : leg.wheelchairAccessible === "NOT_ACCESSIBLE"
              ? false
              : undefined,
        geometry: leg.legGeometry
          ? decodePolyline(
              leg.legGeometry.points,
              leg.legGeometry.precision || 6,
            )
          : undefined,
        instructions: (leg.steps ?? [])
          .map(
            (step) =>
              `${(step.relativeDirection || "Continue").replaceAll("_", " ").toLowerCase()}${step.streetName ? ` on ${step.streetName}` : ""}${step.distance ? ` · ${Math.round(step.distance)} m` : ""}`,
          )
          .slice(0, 60),
      })),
    }));
}

export async function freeLocalRoute(
  from: DoorPoint,
  to: DoorPoint,
  time: string,
  arriveBy: boolean,
  options: { wheelchair?: boolean; maxWalkM?: number } = {},
): Promise<LocalRoute[]> {
  let base = process.env.LOCAL_TRANSIT_BASE_URL;
  let attribution: { name: string; url: string } | undefined;
  let approximate = false;
  try {
    const registry = JSON.parse(
      await readFile(
        path.join(process.cwd(), "data/infrastructure/motis/regions.json"),
        "utf8",
      ),
    );
    const within = (p: DoorPoint, b: number[]) =>
      p.lon >= b[0] && p.lat >= b[1] && p.lon <= b[2] && p.lat <= b[3];
    const region = registry.regions.find(
      (r: { bbox: number[]; baseUrl: string }) =>
        within(from, r.bbox) && within(to, r.bbox),
    );
    if (region) {
      base = region.baseUrl;
      if (region.sourceUrl)
        attribution = {
          name: region.publisher || "Regional timetable",
          url: region.sourceUrl,
        };
      approximate = region.accuracy === "approximate-stop-times";
    }
  } catch {
    /* An explicitly configured endpoint works without the regional bootstrap. */
  }
  if (!base) throw new Error("Configure a self-hosted local router");
  const url = new URL("/api/v5/plan", base);
  url.search = new URLSearchParams({
    fromPlace: `${from.lat},${from.lon}`,
    toPlace: `${to.lat},${to.lon}`,
    time,
    arriveBy: String(arriveBy),
    numItineraries: "2",
    maxTransfers: "3",
    transitModes: "BUS,SUBWAY,TRAM,SUBURBAN",
    directModes: "WALK,CAR",
    maxDirectTime: "3600",
    timetable: "true",
  }).toString();
  url.searchParams.set(
    "pedestrianProfile",
    options.wheelchair ? "WHEELCHAIR" : "FOOT",
  );
  if (url.hostname === "api.transitous.org")
    throw new Error(
      "Use a self-hosted router for automated production searches",
    );
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Local routing unavailable");
  return normalizeRoutes(await response.json())
    .filter(
      (r) =>
        r.steps
          .filter((s) => s.mode === "WALK")
          .reduce((n, s) => n + (s.distanceM || 0), 0) <=
          (options.maxWalkM ?? 1400) &&
        (!options.wheelchair ||
          r.steps.every(
            (s) => s.mode === "WALK" || s.wheelchairAccessible === true,
          )),
    )
    .map((r) => ({
      ...r,
      quality: approximate
        ? ("approximate-timetable" as const)
        : r.steps.some((s) => s.mode === "CAR")
          ? ("estimated-access" as const)
          : ("street-verified" as const),
      provider: "Wayvaya local MOTIS / OpenStreetMap · scheduled services",
      attributionUrl: "https://www.openstreetmap.org/copyright",
      attributions: attribution ? [attribution] : [],
    }));
}

export function decodePolyline(
  encoded: string,
  precision = 6,
): [number, number][] {
  if (encoded.length > 500000) return [];
  const coordinates: [number, number][] = [];
  let index = 0,
    lat = 0,
    lon = 0;
  const read = () => {
    let result = 0,
      shift = 0,
      byte: number;
    do {
      if (index >= encoded.length || shift > 30)
        throw new Error("Invalid polyline");
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  try {
    while (index < encoded.length) {
      lat += read();
      lon += read();
      coordinates.push([lat / 10 ** precision, lon / 10 ** precision]);
    }
  } catch {
    return [];
  }
  return coordinates;
}
