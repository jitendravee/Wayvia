import type { DoorPoint, LocalRoute } from "./types";

const headers = { "User-Agent": "WayviaLocalPilot/0.1 (https://wayvia.xyz)", "X-Client-Id": "wayvia-local-pilot" };
// A deliberately small prototype budget; no bulk prefetching or polling.
let nextRequest = 0;
let used = 0;
let budgetDay = "";
let queue: Promise<unknown> = Promise.resolve();
export async function politeFetch(url: URL): Promise<Response> {
  const task = queue.catch(() => undefined).then(async () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== budgetDay) { budgetDay = today; used = 0; }
    if (++used > 200) throw new Error("Prototype daily request limit reached");
    const delay = Math.max(0, nextRequest - Date.now());
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    nextRequest = Date.now() + 1100;
    return fetch(url, { headers, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  });
  queue = task;
  return task;
}

export async function findPlaces(query: string, stationOnly = false): Promise<DoorPoint[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query); url.searchParams.set("limit", "5"); url.searchParams.set("lang", "en");
  if (stationOnly) url.searchParams.append("osm_tag", "railway:station");
  const response = await politeFetch(url);
  if (!response.ok) throw new Error("Place search unavailable");
  const data = await response.json();
  return (data.features ?? []).flatMap((feature: { properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } }) => {
    const p = feature.properties ?? {}, coords = feature.geometry?.coordinates;
    if (!coords || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1]) || p.countrycode !== "IN") return [];
    return [{ label: [...new Set([p.name, p.housenumber, p.street, p.city, p.state].filter(Boolean))].join(", "), lat: coords[1], lon: coords[0] }];
  });
}

interface MotisLeg {
  mode: string; from: { name: string }; to: { name: string }; routeShortName?: string; routeLongName?: string; headsign?: string;
  startTime: string; endTime: string; duration: number; distance?: number; realTime?: boolean;
  steps?: { relativeDirection?: string; streetName?: string; distance?: number }[];
}
interface MotisRoute { startTime: string; endTime: string; duration: number; legs: MotisLeg[]; }

export function normalizeRoutes(data: { itineraries?: MotisRoute[]; direct?: MotisRoute[] }): LocalRoute[] {
  return [...(data.itineraries ?? []), ...(data.direct ?? [])].slice(0, 3).map((r) => ({
    departure: r.startTime, arrival: r.endTime, durationMin: Math.ceil(r.duration / 60),
    provider: "Transitous / OpenStreetMap", attributionUrl: "https://transitous.org/sources/",
    steps: r.legs.map((leg) => ({ mode: leg.mode, from: leg.from.name, to: leg.to.name, line: leg.routeShortName || leg.routeLongName, headsign: leg.headsign, departure: leg.startTime, arrival: leg.endTime, durationMin: Math.ceil(leg.duration / 60), distanceM: leg.distance, realtime: leg.realTime === true,
      instructions: (leg.steps ?? []).map((step) => `${(step.relativeDirection || "Continue").replaceAll("_", " ").toLowerCase()}${step.streetName ? ` on ${step.streetName}` : ""}${step.distance ? ` · ${Math.round(step.distance)} m` : ""}`).slice(0, 60),
    })),
  }));
}

export async function freeLocalRoute(from: DoorPoint, to: DoorPoint, time: string, arriveBy: boolean): Promise<LocalRoute[]> {
  const base = process.env.LOCAL_TRANSIT_BASE_URL || "https://api.transitous.org";
  const url = new URL("/api/v5/plan", base);
  url.search = new URLSearchParams({ fromPlace: `${from.lat},${from.lon}`, toPlace: `${to.lat},${to.lon}`, time, arriveBy: String(arriveBy), numItineraries: "2", maxTransfers: "3", transitModes: "BUS,SUBWAY,TRAM,SUBURBAN", directModes: "WALK,CAR", maxDirectTime: "3600", timetable: "true" }).toString();
  const response = await politeFetch(url);
  if (!response.ok) throw new Error("Local routing unavailable");
  return normalizeRoutes(await response.json());
}
