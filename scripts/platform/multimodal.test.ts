import { test } from "node:test";
import assert from "node:assert/strict";
import { multimodalGraphSearch } from "../../lib/journey/graphSearch";
import type { Place } from "../../lib/places/model";
import type { Leg } from "../../lib/graph/types";
import type { SearchFilters } from "../../lib/journey/filters";
import { toSearchParams } from "../../lib/query/search";
import { DEFAULT_FILTERS } from "../../app/components/filters";

const place = (id: string): Place => ({
  id,
  name: id,
  normalizedName: id,
  latitude: 20,
  longitude: 73,
  hasCoords: true,
  type: "city",
  isHub: true,
});
const A = place("A"),
  B = place("B"),
  C = place("C"),
  D = place("D");
const leg = (
  mode: Leg["mode"],
  from: string,
  to: string,
  departure: number,
  arrival: number,
): Leg => ({
  mode,
  from,
  to,
  departure: "00:00",
  arrival: "00:00",
  travelTime: "01:00",
  trainNo: mode + from + to + departure,
  trainName: "Fixture",
  runningDays: "1111111",
  depAbsMin: departure,
  arrAbsMin: arrival,
  bookingUrl: null,
  source: "live",
});
const filters: SearchFilters = {
  modes: ["train", "bus"],
  maxConnections: 2,
  transferBufferMin: 30,
  maxTransferMin: 720,
};

test("an overnight bus connects to next-day trains while train->bus paths remain independently discoverable", async () => {
  const queried: string[] = [];
  const paths = await multimodalGraphSearch(A, D, "2026-12-22", filters, {
    neighbors: () => [B],
    search: async (mode, from, to, date) => {
      queried.push([mode, from.id, to.id, date].join("|"));
      if (from.id === "A" && to.id === "B" && mode === "bus")
        return [leg(mode, "A", "B", 1380, 1500)];
      if (from.id === "A" && to.id === "B" && mode === "train")
        return [leg(mode, "A", "B", 480, 540)];
      if (
        from.id === "B" &&
        to.id === "D" &&
        mode === "train" &&
        date === "2026-12-23"
      )
        return [leg(mode, "B", "D", 90, 180)];
      if (
        from.id === "B" &&
        to.id === "D" &&
        mode === "bus" &&
        date === "2026-12-22"
      )
        return [leg(mode, "B", "D", 600, 660)];
      return [];
    },
  });
  assert.ok(
    paths.some(
      (p) =>
        p.legs.map((l) => l.mode).join(",") === "bus,train" &&
        p.legs[1].depAbsMin === 1530,
    ),
  );
  assert.ok(
    paths.some((p) => p.legs.map((l) => l.mode).join(",") === "train,bus"),
  );
  assert.ok(queried.includes("train|B|D|2026-12-23"));
  assert.equal(
    new Set(queried).size,
    queried.length,
    "provider edges are fetched once per dated mode/city pair",
  );
});

test("train->bus->train works through two actual hubs and duration limits include waiting", async () => {
  const deps = {
    neighbors: () => [B, C],
    search: async (mode: Leg["mode"], from: Place, to: Place) => {
      if (mode === "train" && from.id === "A" && to.id === "B")
        return [leg(mode, "A", "B", 480, 540)];
      if (mode === "bus" && from.id === "B" && to.id === "C")
        return [leg(mode, "B", "C", 600, 660)];
      if (mode === "train" && from.id === "C" && to.id === "D")
        return [leg(mode, "C", "D", 960, 1020)];
      return [];
    },
  };
  const result = await multimodalGraphSearch(A, D, "2026-12-22", filters, deps);
  assert.ok(
    result.some(
      (p) => p.legs.map((l) => l.mode).join(",") === "train,bus,train",
    ),
  );
  const short = await multimodalGraphSearch(
    A,
    D,
    "2026-12-22",
    { ...filters, maxDurationMinutes: 300 },
    deps,
  );
  assert.equal(
    short.length,
    0,
    "three one-hour rides plus waits do not fit five hours",
  );
});

test("switching from train-only results to mixed or all transport requests both providers", () => {
  const base = {
    from: "Mumbai",
    to: "Ahmedabad",
    date: "2026-12-22",
    travelClass: "3A",
    quota: "GN",
    maxHubs: 10,
    maxConnections: 2 as const,
    modes: ["train" as const],
    page: 1,
    pageSize: 10,
  };
  assert.deepEqual(
    toSearchParams(base, { ...DEFAULT_FILTERS, transport: "mixed" }).modes,
    ["train", "bus"],
  );
  assert.deepEqual(
    toSearchParams(base, { ...DEFAULT_FILTERS, transport: "any" }).modes,
    ["train", "bus"],
  );
  assert.deepEqual(
    toSearchParams(base, { ...DEFAULT_FILTERS, transport: "bus" }).modes,
    ["bus"],
  );
});

test("bus-only discovery finds indirect buses and dense inventories stay inside a finite provider budget", async () => {
  let busCalls = 0;
  const result = await multimodalGraphSearch(
    A,
    D,
    "2026-12-22",
    { ...filters, modes: ["bus"] },
    {
      neighbors: () => [B, C],
      search: async (mode, from, to) => {
        assert.equal(mode, "bus");
        busCalls++;
        if (from.id === "A" && to.id === "D") return [];
        return Array.from({ length: 100 }, (_, i) =>
          leg(mode, from.id, to.id, 120 + i * 10, 180 + i * 10),
        );
      },
    },
  );
  assert.ok(
    result.some(
      (p) => p.legs.length === 2 && p.legs.every((l) => l.mode === "bus"),
    ),
  );
  assert.ok(busCalls <= 18);
  assert.ok(result.length <= 124);
});
