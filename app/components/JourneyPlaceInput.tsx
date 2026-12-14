"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, LocateFixed, MapPin, TrainFront, X } from "lucide-react";
import { getStationCityName } from "@/lib/geo";
import type { JourneyEndpoint } from "@/lib/journey/search-endpoints";
import type { DoorPoint } from "@/lib/door-to-door/types";

interface Props {
  id: string;
  label: string;
  value: string;
  point?: DoorPoint;
  disabled?: boolean;
  currentLocation?: boolean;
  onChange: (place?: JourneyEndpoint) => void;
}

const signature = (value: string, point?: DoorPoint) =>
  JSON.stringify([value, point]);

export default function JourneyPlaceInput({
  id,
  label,
  value,
  point,
  disabled,
  currentLocation,
  onChange,
}: Props) {
  const [text, setText] = useState(point?.label || getStationCityName(value));
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<JourneyEndpoint[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const version = useRef(0);
  const lastSent = useRef(signature(value, point));

  useEffect(() => {
    const next = signature(value, point);
    if (next === lastSent.current) return;
    lastSent.current = next;
    version.current++;
    request.current?.abort();
    // External swaps and share-link hydration replace the entire selection.
    setText(point?.label || getStationCityName(value));
    setQuery("");
    setOpen(false);
    setBusy(false);
    setPlaces([]);
    setMessage("");
  }, [value, point]);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- Invalidate callbacks against the latest request revision on unmount.
      version.current++;
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (query.trim().length < 2) return;
    const controller = new AbortController();
    request.current = controller;
    const revision = version.current;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/journey/endpoints", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: query.trim() }),
          signal: controller.signal,
        });
        const data = await response.json();
        if (controller.signal.aborted || revision !== version.current) return;
        if (!response.ok)
          throw new Error(data.error || "Place lookup is unavailable.");
        setPlaces(data.places ?? []);
        setHighlight(-1);
        setMessage(
          data.notice ||
            (!data.places?.length
              ? "No matches. Try the landmark or street name followed by its city."
              : ""),
        );
      } catch (error) {
        if (!controller.signal.aborted && revision === version.current)
          setMessage(
            error instanceof Error
              ? error.message
              : "Try another nearby place.",
          );
      } finally {
        if (!controller.signal.aborted && revision === version.current)
          setBusy(false);
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  function select(place: JourneyEndpoint) {
    version.current++;
    request.current?.abort();
    lastSent.current = signature(place.routeQuery || "", place.point);
    setText(place.label);
    setQuery("");
    setOpen(false);
    setBusy(false);
    setMessage("");
    setPlaces([]);
    onChange(place);
  }

  function edit(next: string) {
    version.current++;
    request.current?.abort();
    lastSent.current = signature("", undefined);
    setText(next);
    setQuery(next);
    setPlaces([]);
    setHighlight(-1);
    setMessage("");
    setOpen(true);
    setBusy(next.trim().length >= 2);
    onChange();
  }

  async function resolvePoint(point: DoorPoint, revision = ++version.current) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    setPlaces([]);
    try {
      const response = await fetch("/api/journey/endpoints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ point }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (controller.signal.aborted || revision !== version.current) return;
      if (!response.ok || !data.place?.routeQuery)
        throw new Error(data.error || "Choose another nearby landmark.");
      select(data.place);
    } catch (error) {
      if (!controller.signal.aborted && revision === version.current)
        setMessage(
          error instanceof Error
            ? error.message
            : "Place lookup is unavailable.",
        );
    } finally {
      if (!controller.signal.aborted && revision === version.current)
        setBusy(false);
    }
  }

  function choose(place: JourneyEndpoint) {
    if (place.routeQuery) select(place);
    else if (place.point) {
      setQuery("");
      void resolvePoint(place.point);
    }
  }

  function locate() {
    edit("");
    setQuery("");
    setBusy(true);
    const revision = version.current;
    if (!navigator.geolocation) {
      setBusy(false);
      setMessage(
        "Location is unavailable. Search for a nearby landmark instead.",
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (revision === version.current)
          void resolvePoint(
            {
              label: "Current location",
              lat: coords.latitude,
              lon: coords.longitude,
            },
            revision,
          );
      },
      () => {
        if (revision === version.current) {
          setBusy(false);
          setMessage(
            "Location wasn’t shared. Search for an address or landmark instead.",
          );
        }
      },
      { timeout: 10_000, maximumAge: 60_000, enableHighAccuracy: false },
    );
  }

  return (
    <div className="wv-endpoint" ref={container}>
      <label htmlFor={id}>{label}</label>
      <div className="wv-endpoint-input">
        <MapPin size={17} aria-hidden="true" />
        <input
          id={id}
          ref={input}
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-choices`}
          aria-activedescendant={
            open && highlight >= 0 ? `${id}-choice-${highlight}` : undefined
          }
          aria-describedby={`${id}-caption`}
          disabled={disabled}
          value={text}
          placeholder="Address, landmark or city"
          maxLength={300}
          onChange={(e) => edit(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={(e) => {
            if (!container.current?.contains(e.relatedTarget)) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              setHighlight((i) =>
                places.length
                  ? i < 0
                    ? e.key === "ArrowDown"
                      ? 0
                      : places.length - 1
                    : (i + (e.key === "ArrowDown" ? 1 : -1) + places.length) %
                      places.length
                  : -1,
              );
            }
            if (e.key === "Enter" && open && !value) {
              e.preventDefault();
              if (highlight >= 0 && places[highlight])
                choose(places[highlight]);
            }
          }}
        />
        {text && !disabled && (
          <button
            type="button"
            className="wv-endpoint-clear"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => {
              edit("");
              input.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
      <p id={`${id}-caption`} className="wv-endpoint-caption">
        {value
          ? point
            ? `${getStationCityName(value)} · doorstep selected`
            : `${getStationCityName(value)} · city / station search`
          : "Choose a suggestion — we’ll find the city"}
      </p>
      {open && !disabled && (
        <div className="wv-endpoint-menu">
          {currentLocation && (
            <button type="button" className="wv-use-location" onClick={locate}>
              <LocateFixed size={16} /> Use current location
            </button>
          )}
          <div
            id={`${id}-choices`}
            role="listbox"
            aria-label={`${label} suggestions`}
            aria-busy={busy}
          >
            {places.map((place, i) => {
              const Icon =
                place.kind === "city"
                  ? Building2
                  : place.kind === "station"
                    ? TrainFront
                    : MapPin;
              return (
                <button
                  type="button"
                  role="option"
                  tabIndex={-1}
                  id={`${id}-choice-${i}`}
                  key={place.id}
                  aria-selected={highlight === i}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => choose(place)}
                >
                  <Icon size={17} />
                  <span>
                    <strong>{place.label}</strong>
                    <small>
                      {place.kind === "city"
                        ? "City"
                        : place.kind === "station"
                          ? "Railway station"
                          : "Address / landmark"}
                      {place.city
                        ? ` · ${place.city}`
                        : " · identify city on selection"}
                      {place.state && !place.label.includes(place.state)
                        ? `, ${place.state}`
                        : ""}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="wv-place-status" role="status">
            {busy
              ? "Finding places…"
              : message ||
                (!query
                  ? "Type a landmark or address, including the city for better matches."
                  : query.trim().length < 2
                    ? "Type at least 2 characters."
                    : "Select a place to continue.")}
          </p>
          {!!places.length && (
            <small className="wv-place-attribution">
              Address data © OpenStreetMap contributors · Photon
            </small>
          )}
        </div>
      )}
    </div>
  );
}
