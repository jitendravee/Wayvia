import type { AnnotatedJourney } from "../../app/types";
import type { DoorPreferences, LocalRoute } from "../door-to-door/types";
import { getStationCoord } from "../geo";
export type MapPoint = {
  id: string;
  label: string;
  code?: string;
  lat: number;
  lon: number;
  kind: "door" | "station";
  time?: string;
};
export type MapSegment = {
  id: string;
  points: [number, number][];
  mode: string;
  label: string;
  schematic: boolean;
  connectionId?: string;
};
export function buildJourneyMap(
  journey: AnnotatedJourney,
  preferences?: DoorPreferences,
  override?: { connectionId: string; route: LocalRoute },
) {
  const markers: MapPoint[] = [],
    segments: MapSegment[] = [];
  let unmappedServices = 0;
  const station = (index: number, side: "from" | "to") => {
    const leg = journey.legs[index],
      code =
        side === "from"
          ? leg.boardingStation || leg.from
          : leg.deboardingStation || leg.to;
    const resolved = journey.doorPlan?.stops.find(
      (s) => s.key === `${index}-${side}`,
    );
    const supplied = side === "from" ? leg.boardingPoint : leg.alightingPoint;
    const point =
      resolved?.point ||
      supplied ||
      (leg.mode === "train" ? getStationCoord(code) : undefined);
    if (!point) return undefined;
    const marker: MapPoint = {
      id: `${index}-${side}`,
      label:
        resolved?.label ||
        supplied?.label ||
        (leg.mode === "train" ? getStationCoord(code)?.name : undefined) ||
        code,
      code,
      lat: point.lat,
      lon: point.lon,
      kind: "station",
      time: side === "from" ? leg.departure : leg.arrival,
    };
    if (
      !markers.some(
        (m) => m.code === code && m.lat === marker.lat && m.lon === marker.lon,
      )
    )
      markers.push(marker);
    return marker;
  };
  for (let i = 0; i < journey.legs.length; i++) {
    const from = station(i, "from"),
      to = station(i, "to"),
      leg = journey.legs[i];
    if (!from || !to) unmappedServices++;
    if (from && to)
      segments.push({
        id: `service-${i}`,
        points: [
          [from.lat, from.lon],
          [to.lat, to.lon],
        ],
        mode: leg.mode.toUpperCase(),
        label: `${leg.trainName} · ${leg.trainNo}`,
        schematic: true,
      });
  }
  for (const connection of journey.doorPlan?.connections || []) {
    const route =
      override?.connectionId === connection.id
        ? override.route
        : connection.routes[0];
    route?.steps.forEach((step, i) => {
      if (step.geometry?.length)
        segments.push({
          id: `${connection.id}-${i}`,
          points: step.geometry,
          mode: step.mode,
          label: `${step.line || step.mode}: ${step.from} → ${step.to}`,
          schematic: false,
          connectionId: connection.id,
        });
    });
  }
  for (const [id, point, label] of [
    ["origin", preferences?.origin, "Your starting point"],
    ["destination", preferences?.destination, "Your destination"],
  ] as const) {
    if (point)
      markers.push({
        id,
        label: /^[\d.,\s-]+$/.test(point.label) ? label : point.label,
        lat: point.lat,
        lon: point.lon,
        kind: "door",
      });
  }
  const focuses = (journey.doorPlan?.connections || [])
    .filter((c) => segments.some((s) => s.connectionId === c.id))
    .map((c) => ({
      id: c.id,
      label:
        c.kind === "first-mile"
          ? "To the station"
          : c.kind === "last-mile"
            ? "Final connection"
            : "Transfer",
    }));
  return { markers, segments, focuses, unmappedServices };
}
