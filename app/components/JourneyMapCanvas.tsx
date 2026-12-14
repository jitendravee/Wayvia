"use client";
import { useEffect, useMemo } from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Tooltip,
  useMap,
  Popup,
} from "react-leaflet";
import type { buildJourneyMap } from "@/lib/journey/map-model";
import "leaflet/dist/leaflet.css";
type Model = ReturnType<typeof buildJourneyMap>;
function Frame({ model, focus }: { model: Model; focus: string }) {
  const map = useMap();
  const points = useMemo(() => {
    const focused = model.segments
      .filter((s) => s.connectionId === focus)
      .flatMap((s) => s.points);
    return focused.length
      ? focused
      : [
          ...model.markers.map((m) => [m.lat, m.lon] as [number, number]),
          ...model.segments.flatMap((s) => s.points),
        ];
  }, [model, focus]);
  useEffect(() => {
    const fit = () => {
      map.invalidateSize();
      if (points.length)
        map.fitBounds(points, {
          padding: [48, 48],
          maxZoom: 15,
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
export default function JourneyMapCanvas({
  model,
  focus,
}: {
  model: Model;
  focus: string;
}) {
  const focused =
    focus !== "all" && model.segments.some((s) => s.connectionId === focus);
  return (
    <MapContainer
      center={[22.5, 75]}
      zoom={6}
      scrollWheelZoom={false}
      className="wv-leaflet"
      zoomControl={true}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {model.segments
        .filter((s) => !focused || s.connectionId === focus)
        .map((s) => (
          <Polyline
            key={s.id}
            positions={s.points}
            pathOptions={{
              color: s.schematic
                ? "#7052e8"
                : s.mode === "WALK"
                  ? "#718096"
                  : "#168b88",
              weight: s.schematic ? 4 : s.mode === "WALK" ? 3 : 5,
              opacity: s.schematic ? 0.85 : 1,
              dashArray: s.schematic
                ? "8 7"
                : s.mode === "WALK"
                  ? "3 6"
                  : undefined,
              lineCap: "round",
            }}
          >
            <Popup>
              {s.label}
              {s.schematic ? " · Stop-to-stop connection" : ""}
            </Popup>
          </Polyline>
        ))}
      {!focused &&
        model.markers.map((m, i) => (
          <CircleMarker
            key={m.id}
            center={[m.lat, m.lon]}
            radius={m.kind === "door" ? 6 : 7}
            pathOptions={{
              color: "#fff",
              weight: 3,
              fillColor: m.kind === "door" ? "#168b88" : "#7052e8",
              fillOpacity: 1,
            }}
          >
            <Tooltip
              permanent={m.kind === "station"}
              direction={i % 2 === 0 ? "top" : "bottom"}
              offset={[0, i % 2 === 0 ? -8 : 8]}
              className="wv-map-label"
            >
              {m.code || m.label}
            </Tooltip>
            <Popup>
              <strong>{m.label}</strong>
              {m.time && <div>{m.time.replace(".", ":")} IST</div>}
            </Popup>
          </CircleMarker>
        ))}
      <Frame model={model} focus={focus} />
    </MapContainer>
  );
}
