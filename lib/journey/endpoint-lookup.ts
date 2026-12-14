import { politeFetch } from "../door-to-door/free-provider";
import { searchStations } from "../stations";
import { METRO_CLUSTERS } from "../geo";
import { cityNameFromStationName } from "../providers/ixigo/cityResolve";
import {
  photonEndpoint,
  type JourneyEndpoint,
  type PhotonFeature,
} from "./search-endpoints";
import type { DoorPoint } from "../door-to-door/types";

interface Suggestions {
  places: JourneyEndpoint[];
  notice?: string;
}
const cache = new Map<string, { expires: number; value: Suggestions }>();
const pending = new Map<string, Promise<Suggestions>>();

function stationCity(code: string, name: string) {
  const cluster = Object.entries(METRO_CLUSTERS).find(([, c]) =>
    c.stations.includes(code),
  );
  if (cluster?.[0] === "DELHI") return "New Delhi";
  if (cluster?.[0] === "MUMBAI") return "Mumbai";
  return cluster?.[1].city || cityNameFromStationName(name);
}

async function catalogue(query: string): Promise<JourneyEndpoint[]> {
  const stations = await searchStations(query, 8);
  const cities = new Map<string, JourneyEndpoint>();
  for (const station of stations) {
    const city = stationCity(station.code, station.name);
    if (city.toLowerCase().includes(query.toLowerCase()))
      cities.set(city, {
        id: `city:${city.toLowerCase()}`,
        label: city,
        city,
        state: station.state,
        kind: "city",
        routeQuery: city,
      });
  }
  return [
    ...cities.values(),
    ...stations.map((station): JourneyEndpoint => ({
      id: `station:${station.code}`,
      label: station.name,
      city: stationCity(station.code, station.name),
      state: station.state,
      kind: "station",
      routeQuery: station.code,
    })),
  ];
}

async function photon(path: string, params: Record<string, string>) {
  const url = new URL(
    path,
    process.env.PHOTON_URL || "https://photon.komoot.io",
  );
  for (const [key, value] of Object.entries({
    ...params,
    lang: "en",
    // Photon supports country filtering on forward search, not reverse.
    ...(path === "/api/" ? { countrycode: "IN" } : {}),
  }))
    url.searchParams.set(key, value);
  const response = await politeFetch(url);
  if (!response.ok) throw new Error("Address lookup unavailable");
  const data = await response.json();
  return (
    (Array.isArray(data.features) ? data.features : []) as PhotonFeature[]
  )
    .map(photonEndpoint)
    .filter((p): p is JourneyEndpoint => p !== null);
}

export async function searchEndpoints(query: string): Promise<Suggestions> {
  const coordinates = query
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coordinates) {
    const lat = Number(coordinates[1]),
      lon = Number(coordinates[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180)
      return {
        places: [],
        notice: "Those coordinates are outside the valid range.",
      };
    return {
      places: [await resolveEndpoint({ label: "Current location", lat, lon })],
    };
  }
  const key = query.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const running = pending.get(key);
  if (running) return running;
  // The shared public geocoder has a small, serialized daily budget. Avoid
  // building an unbounded queue when several people type simultaneously.
  if (pending.size >= 8)
    return {
      places: await catalogue(query),
      notice:
        "Address lookup is busy. City and station suggestions are still available.",
    };
  const task = (async () => {
    const [addresses, stations] = await Promise.allSettled([
      key.length < 3
        ? Promise.resolve([])
        : photon("/api/", { q: query, limit: "8" }),
      catalogue(query),
    ]);
    const local = stations.status === "fulfilled" ? stations.value : [];
    const remote = addresses.status === "fulfilled" ? addresses.value : [];
    const merged = new Map<string, JourneyEndpoint>();
    // Prefer city results without centroid door points; retain named POIs.
    for (const place of [...remote, ...local]) {
      const dedup =
        place.kind === "city" ? `city:${place.city?.toLowerCase()}` : place.id;
      if (!merged.has(dedup)) merged.set(dedup, place);
    }
    const places = [...merged.values()]
      .sort((a, b) => {
        const score = (p: JourneyEndpoint) =>
          p.kind === "city" && p.city?.toLowerCase() === key ? -1 : 0;
        return score(a) - score(b);
      })
      .slice(0, 10);
    const value: Suggestions = {
      places,
      ...(addresses.status === "rejected"
        ? {
            notice:
              "Address lookup is unavailable. Choose a city or station, or try an address again shortly.",
          }
        : {}),
    };
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(key, {
      value,
      expires:
        Date.now() + (addresses.status === "fulfilled" ? 600_000 : 15_000),
    });
    return value;
  })().finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

export async function resolveEndpoint(
  point: DoorPoint,
): Promise<JourneyEndpoint> {
  // A nearby address's administrative metadata can identify the city. Do
  // not turn the nearest major-city centroid into a claimed containment.
  const candidates = await photon("/reverse", {
    lat: String(point.lat),
    lon: String(point.lon),
    radius: "0.25",
    limit: "5",
  });
  const match = candidates.find((p) => p.city && p.kind !== "city");
  if (!match?.city)
    throw new Error(
      "We couldn’t identify this place’s city. Choose a nearby named address or landmark.",
    );
  const label = point.label === "Current location" ? match.label : point.label;
  return {
    ...match,
    id: `point:${point.lat},${point.lon}`,
    label,
    kind: "place",
    point: { ...point, label },
  };
}
