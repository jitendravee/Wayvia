"use client";
import { useId, useRef, useEffect, useState } from "react";
import type { DoorPoint } from "@/lib/door-to-door/types";

export default function DoorPointInput({ label, value, onChange, currentLocation = false, disabled = false }: { label: string; value?: DoorPoint; onChange: (point?: DoorPoint) => void; currentLocation?: boolean; disabled?: boolean }) {
  const id = useId();
  const [text, setText] = useState(value?.label || "");
  const [choices, setChoices] = useState<DoorPoint[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function search() {
    pending.current?.abort(); const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(""); setChoices([]);
    const coords = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
    if (coords && Math.abs(Number(coords[1])) <= 90 && Math.abs(Number(coords[2])) <= 180) {
      onChange({ label: text.trim(), lat: Number(coords[1]), lon: Number(coords[2]) }); setBusy(false); return;
    }
    try {
      const response = await fetch("/api/journey/places", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: text }), signal: controller.signal });
      const data = await response.json(); if (!response.ok) throw new Error(data.error);
      setChoices(data.places); if (!data.places.length) setError("No matching place. Try a nearby landmark or latitude,longitude.");
    } catch (e) { if (e instanceof Error && e.name !== "AbortError") setError(e.message); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  function locate() {
    if (!navigator.geolocation) { setError("Location is unavailable in this browser."); return; }
    setBusy(true); setError("");
    navigator.geolocation.getCurrentPosition((position) => {
      const point = { label: "My current location", lat: position.coords.latitude, lon: position.coords.longitude };
      setText(point.label); onChange(point); setBusy(false);
    }, () => { setError("Location was not shared. Enter an address or coordinates instead."); setBusy(false); }, { timeout: 10000, maximumAge: 60000 });
  }
  return <div className="min-w-0">
    <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-700">{label}</label>
    <div className="flex gap-2"><input id={id} disabled={disabled || busy} className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={text} placeholder="Address, landmark or latitude,longitude" maxLength={300} onChange={(e) => { pending.current?.abort(); setBusy(false); setText(e.target.value); onChange(undefined); setChoices([]); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} /><button type="button" disabled={disabled || busy || text.trim().length < 3} onClick={() => void search()} className="rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold disabled:opacity-50">{busy ? "Finding…" : "Find"}</button></div>
    {currentLocation && <button disabled={disabled || busy} type="button" onClick={locate} className="mt-2 text-xs font-medium text-teal-800 underline">Use my current location</button>}
    <div aria-live="polite">{value && <p className="mt-1 text-xs text-teal-800">Selected: {value.label} ({value.lat.toFixed(5)}, {value.lon.toFixed(5)})</p>}{error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    {choices.length > 0 && <ul className="mt-2 rounded-lg border border-slate-200 bg-white">{choices.map((point, i) => <li key={i}><button type="button" onClick={() => { setText(point.label); onChange(point); setChoices([]); }} className="w-full px-3 py-2 text-left text-xs hover:bg-teal-50">{point.label}<span className="block text-slate-500">{point.lat.toFixed(5)}, {point.lon.toFixed(5)}</span></button></li>)}</ul>}</div>
  </div>;
}
