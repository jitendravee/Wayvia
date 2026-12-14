import type { DoorPoint, DoorRequest } from "./types";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function validPoint(value: unknown): value is DoorPoint {
  return (
    record(value) &&
    typeof value.label === "string" &&
    value.label.length > 0 &&
    value.label.length <= 300 &&
    typeof value.lat === "number" &&
    Number.isFinite(value.lat) &&
    Math.abs(value.lat) <= 90 &&
    typeof value.lon === "number" &&
    Number.isFinite(value.lon) &&
    Math.abs(value.lon) <= 180
  );
}
export function validRequest(value: unknown): value is DoorRequest {
  if (
    !record(value) ||
    typeof value.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    !Number.isFinite(Date.parse(`${value.date}T00:00:00Z`)) ||
    new Date(`${value.date}T00:00:00Z`).toISOString().slice(0, 10) !==
      value.date
  )
    return false;
  if (!Array.isArray(value.legs) || !value.legs.length || value.legs.length > 6)
    return false;
  if (!record(value.preferences)) return false;
  const prefs = value.preferences;
  if (
    !Number.isInteger(prefs.boardingBufferMin) ||
    Number(prefs.boardingBufferMin) < 10 ||
    Number(prefs.boardingBufferMin) > 180
  )
    return false;
  if (
    [prefs.origin, prefs.destination].some(
      (point) => point !== undefined && !validPoint(point),
    )
  )
    return false;
  if (
    [prefs.includeFirstMile, prefs.includeLastMile].some(
      (v) => v !== undefined && typeof v !== "boolean",
    )
  )
    return false;
  if (
    prefs.departureTime !== undefined &&
    (typeof prefs.departureTime !== "string" ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(prefs.departureTime))
  )
    return false;
  if (
    prefs.maxWalkM !== undefined &&
    (!Number.isInteger(prefs.maxWalkM) ||
      Number(prefs.maxWalkM) < 100 ||
      Number(prefs.maxWalkM) > 10000)
  )
    return false;
  if (prefs.wheelchair !== undefined && typeof prefs.wheelchair !== "boolean")
    return false;
  if (
    Array.isArray(value.legs) &&
    value.legs.some(
      (leg) =>
        record(leg) &&
        [leg.boardingPoint, leg.alightingPoint].some(
          (p) => p !== undefined && !validPoint(p),
        ),
    )
  )
    return false;
  if (
    !value.legs.every(
      (leg) =>
        record(leg) &&
        ["train", "bus", "flight"].includes(String(leg.mode)) &&
        ["from", "to", "trainNo", "trainName"].every(
          (key) =>
            typeof leg[key] === "string" &&
            String(leg[key]).length > 0 &&
            String(leg[key]).length < 300,
        ) &&
        ["depAbsMin", "arrAbsMin"].every(
          (key) =>
            typeof leg[key] === "number" &&
            Number.isFinite(leg[key]) &&
            Number(leg[key]) >= 0 &&
            Number(leg[key]) <= 14 * 1440,
        ) &&
        Number(leg.arrAbsMin) > Number(leg.depAbsMin) &&
        [leg.boardingStation, leg.deboardingStation].every(
          (v) => v === undefined || (typeof v === "string" && v.length < 100),
        ),
    )
  )
    return false;
  if (
    value.overrides !== undefined &&
    (!record(value.overrides) ||
      Object.entries(value.overrides).some(
        ([key, point]) =>
          !/^\d-(from|to)$/.test(key) ||
          Number(key[0]) >= (value.legs as unknown[]).length ||
          !validPoint(point),
      ))
  )
    return false;
  return true;
}
