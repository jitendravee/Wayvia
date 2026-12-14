import { AsyncLocalStorage } from "node:async_hooks";
import type { Mode } from "../graph/types";
export type ProviderOutcome = {
  provider: string;
  mode: Mode;
  status: "success" | "empty" | "unsupported" | "unavailable" | "rate_limited";
  observedAt: string;
  count: number;
  message?: string;
};
const context = new AsyncLocalStorage<ProviderOutcome[]>();
export const withProviderObservations = <T>(
  run: () => Promise<T>,
  observations: ProviderOutcome[],
) => context.run(observations, run);
export const recordProviderObservation = (observation: ProviderOutcome) =>
  context.getStore()?.push(observation);
export const providerFailures = () =>
  context
    .getStore()
    ?.some((o) => o.status === "unavailable" || o.status === "rate_limited") ||
  false;
