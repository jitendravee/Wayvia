import { getStationCoord } from "../geo";
import { searchStations } from "../stations";
import { readIndex } from "../station-rag/service";
import { retrieve } from "../station-rag/retrieval";
import { retrieveDatabaseEvidence } from "../station-rag/database-retrieval";
import { planDoorJourney } from "./planner";
import { findPlaces, freeLocalRoute } from "./free-provider";
import { readLocalFeeds } from "./local-feed";
import { regionalRoutes } from "./regional-router";
import type { DoorRequest, DoorPoint, DoorStop } from "./types";

const stationPoints = new Map<string, Promise<DoorPoint | undefined>>();
async function stationPoint(code: string, name: string) {
  if (!stationPoints.has(code)) {
    if (stationPoints.size > 500) stationPoints.clear();
    const promise = findPlaces(`${name} railway station India`, true)
      .then((points) => points[0])
      .catch(() => undefined);
    stationPoints.set(code, promise);
    void promise.then((point) => {
      if (!point) stationPoints.delete(code);
    });
  }
  return stationPoints.get(code)!;
}

export async function buildDoorPlan(input: DoorRequest) {
  const index = await readIndex().catch(() => null);
  const feeds = await readLocalFeeds();
  return planDoorJourney(input, {
    async route(from, to, time, arriveBy) {
      const online = process.env.LOCAL_TRANSIT_BASE_URL
        ? await freeLocalRoute(
            from,
            to,
            time,
            arriveBy,
            input.preferences,
          ).catch(() => [])
        : [];
      if (online.length) return online;
      const local = feeds.flatMap((feed) =>
        regionalRoutes(feed, from, to, time, arriveBy, {
          ...input.preferences,
          maxTransfers: 1,
        }),
      );
      return local.sort((a, b) => a.durationMin - b.durationMin).slice(0, 4);
    },
    async resolveStop(leg, side, key, override): Promise<DoorStop> {
      const code = (
        side === "from"
          ? leg.boardingStation || leg.from
          : leg.deboardingStation || leg.to
      ).trim();
      const staticGeo = leg.mode === "train" ? getStationCoord(code) : null;
      const exactGeo =
        staticGeo?.code.toUpperCase() === code.toUpperCase() ? staticGeo : null;
      let name = exactGeo?.name;
      if (!name && leg.mode === "train")
        name = (await searchStations(code, 8)).find(
          (s) => s.code.toUpperCase() === code.toUpperCase(),
        )?.name;
      const supplied = side === "from" ? leg.boardingPoint : leg.alightingPoint;
      const point =
        override ||
        supplied ||
        (exactGeo
          ? { label: name || code, lat: exactGeo.lat, lon: exactGeo.lon }
          : name && !leg.isGap && leg.source !== "mock"
            ? await stationPoint(code, name)
            : undefined);
      const label =
        override?.label ||
        (name
          ? `${name} railway station (${code})`
          : `${code} · ${leg.mode === "bus" ? "exact bus stop needed" : leg.mode === "flight" ? "airport terminal needed" : "station location needed"}`);
      // Exact aliases only, and never attach railway/metro directions to a city-only bus result.
      const entity =
        leg.mode !== "bus" &&
        index?.entities.find((entity) =>
          entity.aliases.some((a) => a.toLowerCase() === code.toLowerCase()),
        );
      const databaseEvidence = entity
        ? await retrieveDatabaseEvidence(
            entity.id,
            "entrance lift metro access",
          )
        : null;
      const evidence =
        databaseEvidence ??
        (entity && index
          ? retrieve(index, entity.id, "entrance lift metro access")
              .slice(0, 2)
              .map((chunk) => {
                const source = index.sources.find(
                  (source) => source.id === chunk.sourceId,
                )!;
                return {
                  id: chunk.id,
                  text: chunk.text,
                  title: source.title,
                  publisher: source.publisher,
                  url: source.url + (chunk.page ? `#page=${chunk.page}` : ""),
                  page: chunk.page,
                  historical: source.historical,
                  note: source.note,
                  retrievedAt: source.retrievedAt,
                };
              })
          : []);
      return {
        key,
        code,
        label,
        mode: leg.mode,
        point,
        precision: override ? "user-selected" : point ? "station" : "unknown",
        evidence,
      };
    },
  });
}
