import type { AnnotatedJourney } from "@/app/types";
import type { SearchInput } from "../platform/searches";
import type { DoorPoint } from "../door-to-door/types";
export type TripState =
  | "selected"
  | "booking_pending"
  | "ready"
  | "on_leg"
  | "transferring"
  | "completed"
  | "at_risk"
  | "disrupted"
  | "needs_confirmation";
export type TripEvent = {
  id: string;
  at: string;
  kind: string;
  message: string;
};
export type TripObservation = {
  serviceId: string;
  provider: string;
  fetchedAt: string;
  observedAt?: string;
  status: "reported" | "unavailable" | "unverified-date";
  delayMin?: number;
  platform?: string;
  message: string;
  cancelled?: boolean;
  connectionAtRisk?: boolean;
  predictedArrival?: string;
};
export type Revision = {
  id: string;
  at: string;
  journey: AnnotatedJourney;
  reason: string;
  startLegIndex?: number;
};
export interface ActiveTrip {
  input: SearchInput;
  state: TripState;
  currentLeg: number;
  onboard?: boolean;
  position?: DoorPoint;
  revisions: Revision[];
  tickets: Record<
    string,
    { confirmedAt: string; verification: "passenger-reported" }
  >;
  events: TripEvent[];
  observations: TripObservation[];
  proposal?: Revision;
  notification?: { endpoint: string; keys: { p256dh: string; auth: string } };
  lastPolledAt?: string;
  localProgress?: Record<string, number>;
}
export const serviceKey = (leg: AnnotatedJourney["legs"][number]) =>
  [
    leg.mode,
    leg.trainNo,
    leg.boardingStation || leg.from,
    leg.deboardingStation || leg.to,
    leg.depAbsMin,
  ].join(":");
