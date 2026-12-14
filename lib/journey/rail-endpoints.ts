import type { Place } from "../places/model";
import { METRO_CLUSTERS } from "../geo";
/** A provider's metropolitan query may include nearby services that do not reach
 * the selected city. Only known city terminals establish a complete rail endpoint.
 * Extended tickets are validated against actual boarding/alighting stations. */
export function railEndpointMatchesPlace(code: string, place: Place) {
  const stations = new Set(
    place.railway?.stations.map((s) => s.code.toUpperCase()) || [],
  );
  for (const cluster of Object.values(METRO_CLUSTERS)) {
    if (cluster.stations.some((s) => stations.has(s)))
      for (const station of cluster.stations) stations.add(station);
  }
  return stations.has(code.toUpperCase());
}
