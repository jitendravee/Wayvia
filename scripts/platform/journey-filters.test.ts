import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_FILTERS,
  applyFilters,
  resetFilters,
} from "../../app/components/filters";
import {
  filterLeg,
  refineLeg,
  sameSearchRequest,
  type LegQueryState,
} from "../../lib/journey/filter-state";
import { toSearchParams } from "../../lib/query/search";
import { leadingAvailableJourneys } from "../../lib/journey/comparison";
import { journeyLegDetails } from "../../lib/journey/presentation";
import type { AnnotatedJourney } from "../../app/types";

const state = (): LegQueryState => ({
  travelClass: "3A",
  quota: "GN",
  maxConnections: 2,
  maxHubs: 10,
  modes: ["train"],
  page: 4,
  filters: {
    ...DEFAULT_FILTERS,
    transport: "train",
    departure: "morning",
    confirmedOnly: true,
    maxFare: 2500,
  },
});
const params = (s: LegQueryState) =>
  toSearchParams(
    {
      ...s,
      modes: ["train", "bus"],
      from: "Mumbai",
      to: "Ahmedabad",
      date: "2026-12-22",
      pageSize: 10,
    },
    s.filters,
  );

test("SL and quota changes preserve transport and every display filter; switching modes remembers rail settings", () => {
  const initial = state();
  const sleeper = refineLeg(initial, { travelClass: "SL", quota: "TQ" });
  assert.deepEqual(sleeper.filters, initial.filters);
  assert.equal(sleeper.page, 1);
  assert.equal(params(sleeper).travelClass, "SL");
  assert.deepEqual(params(sleeper).modes, ["train"]);
  for (const transport of ["bus", "mixed", "any", "train"] as const) {
    const next = filterLeg(sleeper, { ...sleeper.filters, transport });
    assert.equal(next.travelClass, "SL");
    assert.equal(next.quota, "TQ");
    assert.equal(next.filters.departure, "morning");
    assert.equal(next.filters.maxFare, 2500);
  }
});
test("class, quota, breadth, mode and pagination changes never hydrate a different search's initial response", () => {
  const initial = params(state());
  assert.equal(sameSearchRequest(initial, { ...initial }), true);
  assert.equal(
    sameSearchRequest({ b: 2, a: { y: 1, x: 2 } }, { a: { x: 2, y: 1 }, b: 2 }),
    true,
  );
  for (const changed of [
    { travelClass: "SL" },
    { quota: "TQ" },
    { maxHubs: 20 },
    { maxConnections: 3 },
    { transport: "bus" },
    { page: 2 },
  ])
    assert.equal(sameSearchRequest({ ...initial, ...changed }, initial), false);
});
test("reset remains in the chosen transport and impossible mixed/direct and bus/three-change combinations are normalized", () => {
  const initial = state();
  for (const transport of ["train", "bus", "mixed", "any"] as const) {
    const reset = filterLeg(initial, resetFilters(transport));
    assert.equal(reset.filters.transport, transport);
    assert.equal(reset.filters.maxFare, null);
    assert.equal(reset.travelClass, "3A");
  }
  assert.equal(
    filterLeg(initial, {
      ...initial.filters,
      transport: "mixed",
      connections: "direct",
    }).filters.connections,
    "any",
  );
  const rail = filterLeg(initial, {
    ...initial.filters,
    connections: "threeChanges",
  });
  assert.equal(rail.maxConnections, 3);
  assert.equal(
    refineLeg(rail, { maxConnections: 1 }).filters.connections,
    "oneChange",
  );
  const bus = filterLeg(rail, { ...rail.filters, transport: "bus" });
  assert.equal(bus.filters.connections, "twoChanges");
  assert.equal(params(bus).maxConnections, 2);
  assert.equal(bus.maxConnections, 3); // rail exploration preference survives the switch
});

function journey(id: string, status = "AVAILABLE"): AnnotatedJourney {
  return {
    legs: [
      {
        mode: "train",
        trainNo: id,
        trainName: "Service",
        from: "NDLS",
        to: "KOTA",
        departure: "23:00",
        arrival: "01:00",
        depAbsMin: 1380,
        arrAbsMin: 1500,
        availability: { category: status, count: 4, rawStatus: status },
      },
    ],
    totalFare: 500,
    totalDurationMin: 120,
    modesUsed: ["train"],
    connections: 0,
  } as AnnotatedJourney;
}
test("a fare cap excludes unpriced journeys rather than presenting them as within budget", () => {
  const known = journey("a"),
    unknown = { ...journey("b"), totalFare: null };
  assert.deepEqual(
    applyFilters([known, unknown], { ...DEFAULT_FILTERS, maxFare: 500 }),
    [known],
  );
  assert.equal(applyFilters([known, unknown], DEFAULT_FILTERS).length, 2);
});
test("comparison uses only five leading unique available options, excluding stale flags, zero seats and infeasible transfers", () => {
  const all = Array.from({ length: 7 }, (_, i) => journey(String(i)));
  const infeasible = {
    ...journey("bad"),
    connectionSupport: "infeasible" as const,
  };
  const zero = journey("zero");
  zero.legs[0].availability!.count = 0;
  const stale = { ...journey("stale", "WAITLIST"), fullyConfirmed: true };
  assert.deepEqual(
    leadingAvailableJourneys([stale, infeasible, zero, all[0], all[0], ...all]),
    all.slice(0, 5),
  );
  assert.deepEqual(leadingAvailableJourneys([stale, infeasible, zero]), []);
});
test("card legs expose physical endpoints, overnight dates and actual transfer windows, including cross-station and ticket splits", () => {
  const j = journey("123");
  j.legs[0].boardingStation = "NZM";
  j.legs.push({
    ...j.legs[0],
    trainNo: "456",
    boardingStation: undefined,
    from: "KOTA",
    to: "ADI",
    departure: "02:15",
    arrival: "08:00",
    depAbsMin: 1575,
    arrAbsMin: 1920,
  });
  const steps = journeyLegDetails(j, "2026-12-22");
  assert.match(steps[0].from, /NZM/);
  assert.equal(steps[0].toDate, "2026-12-23");
  assert.equal(steps[1].fromDate, "2026-12-23");
  assert.equal(steps[0].transfer!.minutes, 75);
  assert.equal(steps[0].transfer!.sameStop, true);
  j.legs[1].trainNo = "123";
  j.legs[1].isSameTrainSplit = true;
  assert.equal(journeyLegDetails(j)[0].transfer!.sameTrain, true);
  j.legs[1].boardingStation = "SGAC";
  assert.equal(journeyLegDetails(j)[0].transfer!.sameStop, false);
  assert.equal(journeyLegDetails(j)[0].transfer!.sameTrain, false);
  j.legs[1].mode = "bus";
  j.legs[1].boardingPoint = {
    label: "Confirmed bus boarding stop",
    lat: 25,
    lon: 75,
  };
  assert.equal(journeyLegDetails(j)[1].from, "Confirmed bus boarding stop");
});
