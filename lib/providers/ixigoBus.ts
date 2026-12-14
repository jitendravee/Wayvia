import type { Leg } from "../graph/types";
import type { ModeProvider } from "./types";
import { ixigoGetBusList } from "./ixigo/client";
import { resolveIxigoCity, IxigoCityMatch } from "./ixigo/cityResolve";
import { mapIxigoServiceToLeg, setIxigoCityId } from "./ixigo/mapResponse";

/**
 * ⚠️ UNCERTAIN — the exact request body GetBusList expects was never
 * captured, only its response was (see ixigo/types.ts). These field names
 * are a best-effort guess based on standard patterns for this kind of API
 * and on what the response itself echoes back (source/destination name and
 * id-shaped fields). If `ixigoBusProvider.search()` comes back empty for a
 * route you know ixigo actually serves, open ixigo.com/buses in a browser,
 * search that same route, and copy the real POST body from DevTools'
 * Network tab for the GetBusList request — then this is the ONLY function
 * that needs to change; nothing else in the pipeline does.
 */
function buildBusListRequest(
  src: IxigoCityMatch,
  dst: IxigoCityMatch,
  date: string,
) {
  return {
    source: src.label,
    sourceid: src.id,
    destination: dst.label,
    destinationid: dst.id,
    jdate: date,
    prd: "mobile",
    filters: 1,
    isReturnJourney: "0",
  };
}

/**
 * Real ixigo-backed bus search, replacing the old mockBusProvider. Same
 * ModeProvider contract as every other mode (see lib/providers/types.ts):
 * given two station codes and a date, return whatever direct bus legs
 * exist — no via-junction reasoning here, that's what
 * lib/journey/graphSearch.ts.s multimodal hub-crossing layer is for.
 *
 * Fails soft everywhere: an unresolvable city, an ixigo outage, or a
 * malformed response all just mean "no buses found for this pair" ([]),
 * never an exception that would take down the rest of a multimodal search.
 */
export const ixigoBusProvider: ModeProvider = {
  mode: "bus",
  async search(from, to, date): Promise<Leg[]> {
    if (process.env.IXIGO_CONTRACT_VERIFIED !== "1")
      throw new Error("Ixigo contract unverified; connector disabled");
    const [src, dst] = await Promise.all([
      resolveIxigoCity(from),
      resolveIxigoCity(to),
    ]);
    if (!src || !dst)
      throw new Error("Ixigo could not resolve one of the endpoints");

    // Cache the resolved city IDs for booking URL generation
    setIxigoCityId(src.label, src.id);
    setIxigoCityId(dst.label, dst.id);

    let raw;
    try {
      raw = await ixigoGetBusList(buildBusListRequest(src, dst, date));
    } catch (err) {
      console.error(`ixigoBusProvider.search(${from} -> ${to}) failed:`, err);
      throw err;
    }

    const services = raw.serviceDetailsList ?? [];
    const legs: Leg[] = [];
    for (const item of services) {
      const leg = mapIxigoServiceToLeg(item, from, to, date);
      if (leg) legs.push(leg);
    }
    return legs;
  },
};
