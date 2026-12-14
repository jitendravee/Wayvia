import type { DoorPoint } from "../door-to-door/types";
import type { TripLeg } from "../../app/types";

export interface JourneyEndpoint {
  id: string;
  label: string;
  city?: string;
  state?: string;
  kind: "city" | "station" | "place";
  routeQuery?: string;
  point?: DoorPoint;
}

export interface PhotonFeature {
  properties?: Record<string, unknown>;
  geometry?: { coordinates?: number[] };
}

/** City metadata comes from the geocoder, never from words in a POI name. */
export function photonEndpoint(feature: PhotonFeature): JourneyEndpoint | null {
  const p = feature.properties ?? {};
  const c = feature.geometry?.coordinates;
  if (
    String(p.countrycode).toUpperCase() !== "IN" ||
    !c ||
    !Number.isFinite(c[0]) ||
    !Number.isFinite(c[1]) ||
    Math.abs(c[0]) > 180 ||
    Math.abs(c[1]) > 90
  )
    return null;
  const str = (key: string) =>
    typeof p[key] === "string" ? (p[key] as string).trim() : "";
  const isCity =
    p.type === "city" ||
    (p.osm_key === "place" &&
      ["city", "town", "village", "municipality"].includes(str("osm_value")));
  const city = isCity
    ? str("name")
    : str("city") || str("town") || str("village");
  const label = [
    ...new Set(
      [
        str("name"),
        [str("housenumber"), str("street")].filter(Boolean).join(" "),
        str("locality"),
        city,
        str("state"),
      ].filter(Boolean),
    ),
  ].join(", ");
  if (!label) return null;
  return {
    id: `osm:${p.osm_type ?? ""}:${p.osm_id ?? `${c[0]},${c[1]}`}`,
    label,
    city: city || undefined,
    state: str("state") || undefined,
    kind: isCity ? "city" : "place",
    routeQuery: city || undefined,
    // A city centroid is not somebody's doorstep.
    ...(!isCity ? { point: { label, lat: c[1], lon: c[0] } } : {}),
  };
}

/** Extra stops are via cities; their date is the onward departure date. */
export function buildSearchLegs(
  from: string,
  to: string,
  date: string,
  via: { to: string; date: string }[],
): TripLeg[] {
  const chain = [from, ...via.map((s) => s.to), to];
  return chain.slice(0, -1).map((city, i) => ({
    from: city,
    to: chain[i + 1],
    date: i === 0 ? date : via[i - 1].date,
  }));
}
