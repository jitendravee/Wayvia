import { z } from "zod";
import type { AnnotatedLeg } from "@/app/types";
import { dateAtOffset } from "../journey/service-date";
export const liveObservationSchema = z.object({
  serviceId: z.string().min(1).max(100),
  serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stopCode: z.string().min(1).max(100),
  observedAt: z.string().datetime({ offset: true }),
  status: z.enum(["scheduled", "delayed", "cancelled"]),
  predictedArrival: z.string().datetime({ offset: true }).optional(),
  predictedDeparture: z.string().datetime({ offset: true }).optional(),
  platform: z.string().max(30).optional(),
});
export type LiveObservation = z.infer<typeof liveObservationSchema>;
export function validateLiveObservation(
  value: unknown,
  expected: { serviceId: string; serviceDate: string; stopCode: string },
  now = Date.now(),
): LiveObservation | null {
  const parsed = liveObservationSchema.safeParse(value);
  if (!parsed.success) return null;
  const o = parsed.data,
    age = now - Date.parse(o.observedAt);
  if (
    o.serviceId !== expected.serviceId ||
    o.serviceDate !== expected.serviceDate ||
    o.stopCode.toUpperCase() !== expected.stopCode.toUpperCase() ||
    age > 5 * 60000 ||
    age < -60000
  )
    return null;
  return o;
}
export async function liveTrainObservation(
  leg: AnnotatedLeg,
  date: string,
  onboard: boolean,
): Promise<LiveObservation | null> {
  const endpoint = process.env.RAIL_STATUS_PROVIDER_URL;
  if (!endpoint) return null;
  const serviceDate = dateAtOffset(date, Math.floor(leg.depAbsMin / 1440)),
    stopCode = onboard
      ? leg.deboardingStation || leg.to
      : leg.boardingStation || leg.from;
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  )
    throw new Error("Operational provider must use HTTPS");
  url.searchParams.set("serviceId", leg.trainNo);
  url.searchParams.set("serviceDate", serviceDate);
  url.searchParams.set("stopCode", stopCode);
  const response = await fetch(url, {
    headers: process.env.RAIL_STATUS_API_KEY
      ? { Authorization: `Bearer ${process.env.RAIL_STATUS_API_KEY}` }
      : {},
    signal: AbortSignal.timeout(5000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Operational provider unavailable");
  return validateLiveObservation(await response.json(), {
    serviceId: leg.trainNo,
    serviceDate,
    stopCode,
  });
}
export function connectionAtRisk(
  observation: LiveObservation,
  nextDeparture: string,
  travelAndProcessingMin: number,
) {
  if (observation.status === "cancelled") return true;
  if (!observation.predictedArrival) return false;
  return (
    Date.parse(observation.predictedArrival) + travelAndProcessingMin * 60000 >
    Date.parse(nextDeparture)
  );
}
