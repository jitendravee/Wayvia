import type { GuideEvidence } from "../station-rag/types";

export interface DoorPoint {
  label: string;
  lat: number;
  lon: number;
}
export interface DoorPreferences {
  origin?: DoorPoint;
  destination?: DoorPoint;
  boardingBufferMin: number;
  includeFirstMile?: boolean;
  includeLastMile?: boolean;
  departureTime?: string;
  maxWalkM?: number;
  wheelchair?: boolean;
}
export interface DoorLeg {
  mode: "train" | "bus" | "flight";
  from: string;
  to: string;
  trainNo: string;
  trainName: string;
  depAbsMin: number;
  arrAbsMin: number;
  boardingStation?: string;
  deboardingStation?: string;
  isSameTrainSplit?: boolean;
  isGap?: boolean;
  source?: "live" | "mock";
  boardingPoint?: DoorPoint;
  alightingPoint?: DoorPoint;
}
export interface DoorRequest {
  date: string;
  legs: DoorLeg[];
  preferences: DoorPreferences;
  overrides?: Record<string, DoorPoint>;
}
export interface DoorStop {
  key: string;
  code: string;
  label: string;
  mode: DoorLeg["mode"];
  point?: DoorPoint;
  precision: "station" | "user-selected" | "unknown";
  evidence: GuideEvidence[];
}
export interface LocalStep {
  mode: string;
  from: string;
  to: string;
  line?: string;
  headsign?: string;
  departure: string;
  arrival: string;
  durationMin: number;
  distanceM?: number;
  realtime: boolean;
  wheelchairAccessible?: boolean;
  instructions: string[];
  tripId?: string;
  sourceId?: string;
  geometry?: [number, number][];
  routeId?: string;
  fromStopId?: string;
  toStopId?: string;
}
export interface LocalRoute {
  departure: string;
  arrival: string;
  durationMin: number;
  steps: LocalStep[];
  provider: string;
  attributionUrl: string;
  quality?: "street-verified" | "estimated-access" | "approximate-timetable";
  attributions?: { name: string; url: string }[];
}
export interface LocalConnection {
  id: string;
  kind: "first-mile" | "transfer" | "last-mile";
  from: string;
  to: string;
  fromStopKey?: string;
  toStopKey?: string;
  status:
    | "planned"
    | "unresolved"
    | "unavailable"
    | "infeasible"
    | "same-station"
    | "stay-on-board";
  message: string;
  earliestDeparture?: string;
  arriveBy?: string;
  routes: LocalRoute[];
  evidence: GuideEvidence[];
}
export interface DoorPlan {
  connections: LocalConnection[];
  stops: DoorStop[];
  status: "partial" | "planned" | "infeasible";
  generatedAt: string;
  boardingBufferMin: number;
  notice: string;
}
