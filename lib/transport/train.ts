import {
  directSearch,
  discoverJourneys,
  DiscoverOptions,
  GraphDiscoveryResult,
} from "../graph/discover";
import { DEFAULT_HUBS } from "../graph/hubs";
import type { Leg } from "../graph/types";
import type { Place } from "../places/model";
import type { TransportProvider } from "./types";

const HUB_CODES = new Set(DEFAULT_HUBS.map((h) => h.code.toUpperCase()));

/**
 * The station this place's train searches should actually use.
 * Selects the highest-priority station for the place:
 * 1. Curated major national junction hub (e.g. LKO for Lucknow, NDLS for Delhi, CSMT for Mumbai)
 * 2. Major passenger terminal/junction (Central, Junction, Terminus, Cantt)
 * 3. Non-cabin passenger station over railway cabins/yards
 */
function primaryStationCode(place: Place): string | null {
  const stations = place.railway?.stations;
  if (!stations || stations.length === 0) return null;

  // 1. If one of the stations is in DEFAULT_HUBS, that is the primary station
  const hub = stations.find((s) => HUB_CODES.has(s.code.toUpperCase()));
  if (hub) return hub.code;

  // 2. If one of the stations is a designated Junction, Central, or Terminus
  const major = stations.find((s) =>
    /\b(Junction|Jn|Central|Terminus|Cantt|Cantonment)\b/i.test(s.name),
  );
  if (major) return major.code;

  // 3. Fallback to first non-cabin station
  const nonCabin = stations.find(
    (s) =>
      !/\b(Cabin|Cb|Yard|Siding|Goods)\b/i.test(s.name) &&
      !/\(.*\)/.test(s.name),
  );
  if (nonCabin) return nonCabin.code;

  return stations[0].code;
}

/**
 * `TransportProvider.searchConnections` for train — a thin adapter over
 * the existing `directSearch`. This is deliberately NOT a rewrite of the
 * eRail integration: lib/graph/discover.ts, lib/erail/* are untouched and
 * fully reused, per the "do not duplicate the eRail implementation, adapt
 * it into the provider abstraction" instruction.
 */
export const trainProvider: TransportProvider = {
  mode: "train",
  async searchConnections(from, to, date, opts): Promise<Leg[]> {
    const fromCode = primaryStationCode(from);
    const toCode = primaryStationCode(to);
    if (!fromCode || !toCode) return [];
    const candidates = await directSearch(fromCode, toCode, { date, ...opts });
    return candidates
      .filter(
        (c) => c.legs.length === 1 && c.extensionType !== "origin_extension",
      )
      .map((c) => ({
        ...c.legs[0],
        mode: "train" as const,
        source: c.legs[0].source ?? ("live" as const),
      }));
  },
};

/**
 * Train's OWN multi-hop discovery — the tiered live-directory + dynamic +
 * two/three-hub engine in lib/graph/discover.ts. Exposed separately (not
 * through the generic TransportProvider.searchConnections contract, which
 * only does point-to-point edges) because it already explores far deeper
 * and more cheaply for pure-train journeys than the generic Place-graph
 * BFS in lib/journey/graphSearch.ts could — re-deriving that logic
 * generically would be strictly worse for the one mode that already has a
 * mature implementation. lib/journey/searchService.ts calls this directly
 * for train-train chains, and leaves genuinely cross-mode chains to the
 * generic engine.
 */
export async function trainMultiHopSearch(
  from: Place,
  to: Place,
  opts: DiscoverOptions,
): Promise<GraphDiscoveryResult | null> {
  const fromCode = primaryStationCode(from);
  const toCode = primaryStationCode(to);
  if (!fromCode || !toCode) return null;

  // Pass the resolved Place's real coordinates through, so hub-relevance
  // scoring (lib/graph/hubs.ts's scoreHub) still works geographically even
  // when `from`/`to` are small stations that aren't themselves one of the
  // curated DEFAULT_HUBS junctions — without this, a search whose
  // endpoint isn't in that ~100-station list falls back to scoring every
  // candidate hub as equally (neutrally) relevant, which is a lot less
  // useful for a search like "Pune -> Rohtak" than knowing Rohtak sits
  // northwest of Delhi and scoring hubs accordingly.
  return discoverJourneys(fromCode, toCode, {
    ...opts,
    originCoords: from.hasCoords
      ? { lat: from.latitude, lon: from.longitude }
      : opts.originCoords,
    destCoords: to.hasCoords
      ? { lat: to.latitude, lon: to.longitude }
      : opts.destCoords,
  });
}
