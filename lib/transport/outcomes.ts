import type { Leg, Mode } from "../graph/types";
import type { Place } from "../places/model";
import { getProvider } from "./registry";
import { busSearchEnabled } from "../providers/ixigo/config";

import {
  recordProviderObservation,
  type ProviderOutcome,
} from "./observations";
export { withProviderObservations, type ProviderOutcome } from "./observations";
export async function providerSearch(
  mode: Mode,
  from: Place,
  to: Place,
  date: string,
  opts: { transferBufferMin?: number },
): Promise<Leg[]> {
  const provider =
    mode === "train" ? "erail" : mode === "bus" ? "ixigo" : "flight";
  let legs: Leg[] = [];
  let status: ProviderOutcome["status"] = "empty";
  let message: string | undefined;
  if (mode === "flight" || (mode === "bus" && !busSearchEnabled())) {
    status = "unsupported";
    message = "Provider contract is not enabled.";
  } else
    try {
      legs = await getProvider(mode).searchConnections(from, to, date, opts);
      status = legs.length ? "success" : "empty";
    } catch (e) {
      message = e instanceof Error ? e.message : "Provider unavailable";
      status = /429|rate.limit/i.test(message) ? "rate_limited" : "unavailable";
    }
  recordProviderObservation({
    provider,
    mode,
    status,
    count: legs.length,
    observedAt: new Date().toISOString(),
    message,
  });
  return legs;
}
