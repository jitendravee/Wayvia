import {
  normalizeFilters,
  type FilterState,
} from "../../app/components/filters";

export interface LegQueryState {
  travelClass: string;
  quota: string;
  maxConnections: 1 | 2 | 3;
  maxHubs: number;
  modes: string[];
  page: number;
  filters: FilterState;
}
export type RefineOpts = Partial<
  Pick<LegQueryState, "travelClass" | "quota" | "maxConnections" | "maxHubs">
>;

export function refineLeg(
  state: LegQueryState,
  next: RefineOpts,
): LegQueryState {
  let connections = state.filters.connections;
  if (
    next.maxConnections === 1 &&
    (connections === "twoChanges" || connections === "threeChanges")
  )
    connections = "oneChange";
  if (next.maxConnections === 2 && connections === "threeChanges")
    connections = "twoChanges";
  return {
    ...state,
    ...next,
    filters: { ...state.filters, connections },
    page: 1,
  };
}

export function filterLeg(
  state: LegQueryState,
  next: FilterState,
): LegQueryState {
  const filters = normalizeFilters(next);
  const required = {
    any: 1,
    direct: 1,
    oneChange: 1,
    twoChanges: 2,
    threeChanges: 3,
  }[filters.connections];
  return {
    ...state,
    filters,
    page: 1,
    maxConnections: Math.max(state.maxConnections, required) as 1 | 2 | 3,
  };
}

/** Every search-changing setting must match before reusing the initial response. */
export function sameSearchRequest<T extends object>(
  current: T,
  initial: T,
): boolean {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, v]) => [key, canonical(v)]),
      );
    return value;
  };
  return (
    JSON.stringify(canonical(current)) === JSON.stringify(canonical(initial))
  );
}
