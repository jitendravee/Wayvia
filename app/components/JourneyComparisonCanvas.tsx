"use client";
import { Fragment, useEffect, useMemo } from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Tooltip,
  useMap,
} from "react-leaflet";
import type { buildJourneyMap } from "@/lib/journey/map-model";
import "leaflet/dist/leaflet.css";
type Route = {
  id: string;
  rank: number;
  color: string;
  model: ReturnType<typeof buildJourneyMap>;
};
function Frame({ routes }: { routes: Route[] }) {
  const map = useMap();
  const points = useMemo(
    () =>
      routes.flatMap((r) => [
        ...r.model.markers.map((m) => [m.lat, m.lon] as [number, number]),
        ...r.model.segments.flatMap((s) => s.points),
      ]),
    [routes],
  );
  useEffect(() => {
    const fit = () => {
      map.invalidateSize();
      if (points.length)
        map.fitBounds(points, {
          padding: [35, 35],
          maxZoom: 13,
          animate: false,
        });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, points]);
  return null;
}
export default function JourneyComparisonCanvas({
  routes,
  selectedKey,
  onSelect,
}: {
  routes: Route[];
  selectedKey: string | null;
  onSelect: (id: string) => void;
}) {
  // Draw the selected option last so shared segments remain clickable and legible.
  const ordered = [...routes].sort(
    (a, b) => Number(a.id === selectedKey) - Number(b.id === selectedKey),
  );
  return (
    <MapContainer
      center={[22.5, 75]}
      zoom={6}
      scrollWheelZoom={false}
      className="wv-leaflet"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {ordered.map((route) => (
        <Fragment key={route.id}>
          {route.model.segments.map((segment) => (
            <Polyline
              key={segment.id}
              positions={segment.points}
              eventHandlers={{ click: () => onSelect(route.id) }}
              pathOptions={{
                color: route.color,
                weight: route.id === selectedKey ? 5 : 3,
                opacity: route.id === selectedKey ? 1 : 0.55,
                dashArray: segment.schematic ? "8 7" : undefined,
              }}
            >
              <Tooltip>
                Option {route.rank} · {segment.label}
              </Tooltip>
            </Polyline>
          ))}
          {route.id === selectedKey &&
            route.model.markers.map((marker) => (
              <CircleMarker
                key={marker.id}
                center={[marker.lat, marker.lon]}
                radius={6}
                pathOptions={{
                  color: "#fff",
                  weight: 2,
                  fillColor: route.color,
                  fillOpacity: 1,
                }}
              >
                <Tooltip>{marker.label}</Tooltip>
              </CircleMarker>
            ))}
        </Fragment>
      ))}
      <Frame routes={routes} />
    </MapContainer>
  );
}
