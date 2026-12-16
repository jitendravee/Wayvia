import type { Leg } from "../graph/types";
import type { ModeProvider } from "./types";
import { ixigoGetBusList } from "./ixigo/client";
import { resolveIxigoCity, type IxigoCityMatch } from "./ixigo/cityResolve";
import { mapIxigoServiceToLeg, setIxigoCityId } from "./ixigo/mapResponse";
import { busSearchEnabled } from "./ixigo/config";

/** Captured from the current public client's ob()/getServiceListV2 contract. */
export function buildBusListRequest(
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
    filters: "1",
    isReturnJourney: "0",
    version: "105",
    seo: 0,
    meta: 0,
  };
}

export const ixigoBusProvider: ModeProvider = {
  mode: "bus",
  async search(from, to, date): Promise<Leg[]> {
    if (!busSearchEnabled())
      throw new Error("Bus search is disabled by BUS_SEARCH_ENABLED=0");
    const [src, dst] = await Promise.all([
      resolveIxigoCity(from),
      resolveIxigoCity(to),
    ]);
    if (!src || !dst)
      throw new Error("Bus provider could not resolve one of the cities");
    if (src.id === dst.id) return [];
    setIxigoCityId(src.label, src.id);
    setIxigoCityId(dst.label, dst.id);
    const raw = await ixigoGetBusList(buildBusListRequest(src, dst, date));
    if (
      raw.journeyDate !== date ||
      Number(raw.sourceId) !== src.id ||
      Number(raw.destinationId) !== dst.id
    )
      throw new Error(
        "Bus response route/date mismatch; no seats were accepted",
      );
    const observedAt = new Date().toISOString();
    const legs = raw.services.flatMap((item) => {
      const leg = mapIxigoServiceToLeg(
        item,
        src.label,
        dst.label,
        date,
        observedAt,
      );
      if (leg) {
        const names = (
          ids: number[] = [],
          choices: { filterID: number; filterName: string }[] = [],
        ) =>
          [
            ...new Set(
              choices
                .filter(
                  (p) =>
                    ids.includes(p.filterID) &&
                    typeof p.filterName === "string",
                )
                .map((p) => p.filterName),
            ),
          ].slice(0, 25);
        leg.busStopOptions = {
          boarding: names(item.filters?.boardingPoints, raw.boardingPointList),
          alighting: names(item.filters?.droppingPoints, raw.droppingPointList),
        };
      }
      return leg ? [leg] : [];
    });
    if (raw.services.length && !legs.length)
      throw new Error(
        "Bus services were returned but no dated timings could be validated",
      );
    return legs;
  },
};
