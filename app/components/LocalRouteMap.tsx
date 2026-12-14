"use client";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Popup,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { LocalRoute } from "@/lib/door-to-door/types";
export default function LocalRouteMap({ route }: { route: LocalRoute }) {
  const steps = route.steps.filter((s) => s.geometry?.length),
    points = steps.flatMap((s) => s.geometry!);
  if (!points.length)
    return (
      <p className="text-xs text-slate-600">
        Mapped geometry is unavailable for this option.
      </p>
    );
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
      <MapContainer
        bounds={points}
        boundsOptions={{ padding: [20, 20] }}
        style={{ height: 260, width: "100%" }}
        scrollWheelZoom={false}
      >
        {
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
        }
        {steps.map((s, i) => (
          <Polyline
            key={i}
            positions={s.geometry!}
            pathOptions={{
              color:
                s.mode === "WALK"
                  ? "#64748b"
                  : s.mode === "CAR"
                    ? "#475569"
                    : "#7c3aed",
              weight: s.mode === "WALK" ? 3 : 5,
              dashArray: s.mode === "WALK" ? "5,6" : undefined,
            }}
          >
            <Popup>
              {s.mode}
              {s.line ? ` · ${s.line}` : ""}: {s.from} → {s.to}
            </Popup>
          </Polyline>
        ))}
        <CircleMarker
          center={points[0]}
          radius={5}
          pathOptions={{
            fillColor: "#7c3aed",
            fillOpacity: 1,
            color: "white",
            weight: 2,
          }}
        />
        <CircleMarker
          center={points.at(-1)!}
          radius={5}
          pathOptions={{
            fillColor: "#059669",
            fillOpacity: 1,
            color: "white",
            weight: 2,
          }}
        />
      </MapContainer>
    </div>
  );
}
