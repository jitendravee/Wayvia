import { test } from "node:test";
import assert from "node:assert/strict";
import { regionalRoutes } from "../../lib/door-to-door/regional-router";
import { rankDoorJourneys } from "../../lib/journey/door-ranking";
import { searchSchema } from "../../lib/platform/searches";
import type { BusFeed } from "../../lib/door-to-door/gtfs";
import type { AnnotatedJourney } from "../../lib/availability";
const point = (label: string, lat: number) => ({ label, lat, lon: 77.2 });
const feed: BusFeed = {
  id: "test",
  source: "https://example.com/feed",
  publisher: "Fixture",
  retrievedAt: "2026-12-14",
  stops: {
    a: { name: "A", lat: 28.6, lon: 77.2 },
    b: { name: "B", lat: 28.63, lon: 77.2 },
    c: { name: "C", lat: 28.66, lon: 77.2 },
  },
  patterns: [
    {
      line: "A-B",
      headsign: "B",
      stops: [
        ["a", 0, 0],
        ["b", 900, 900],
      ],
      departures: [[8 * 3600, "S", "one"]],
    },
    {
      line: "B-C",
      headsign: "C",
      stops: [
        ["b", 0, 0],
        ["c", 900, 900],
      ],
      departures: [[8 * 3600 + 1200, "S", "two"]],
    },
  ],
  calendar: [
    {
      service_id: "S",
      monday: "1",
      start_date: "20260101",
      end_date: "20261231",
    },
  ],
  exceptions: [],
};
test("regional search joins two actual routes in both time directions", () => {
  for (const [anchor, arriveBy] of [
    ["2026-12-21T02:25:00Z", false],
    ["2026-12-21T03:30:00Z", true],
  ] as const) {
    const routes = regionalRoutes(
      feed,
      point("Home", 28.6),
      point("Hotel", 28.66),
      anchor,
      arriveBy,
    );
    assert.ok(routes.length);
    const services = routes[0].steps.filter((s) => s.mode !== "WALK");
    assert.deepEqual(
      services.map((s) => s.line),
      ["A-B", "B-C"],
    );
    assert.ok(
      Date.parse(services[1].departure) > Date.parse(services[0].arrival),
    );
    assert.equal(routes[0].quality, "estimated-access");
    assert.equal(services[0].realtime, false);
  }
});
test("regional search respects exceptions, pickup restrictions and accessibility uncertainty", () => {
  const request = [
    point("Home", 28.6),
    point("Hotel", 28.66),
    "2026-12-21T02:25:00Z",
    false,
  ] as const;
  assert.equal(
    regionalRoutes(
      {
        ...feed,
        exceptions: [
          { service_id: "S", date: "20261221", exception_type: "2" },
        ],
      },
      ...request,
    ).length,
    0,
  );
  assert.equal(
    regionalRoutes(feed, ...request, { wheelchair: true }).length,
    0,
  );
  const blocked = structuredClone(feed);
  blocked.patterns[0].stops[0][3] = "1";
  assert.equal(regionalRoutes(blocked, ...request).length, 0);
});
test("overnight stop times retain the previous service day", () => {
  const overnight = structuredClone(feed);
  overnight.patterns[0].departures = [[25 * 3600, "S", "one"]];
  overnight.patterns[1].departures = [[25 * 3600 + 1200, "S", "two"]];
  const routes = regionalRoutes(
    overnight,
    point("Home", 28.6),
    point("Hotel", 28.66),
    "2026-12-21T19:25:00Z",
    false,
  );
  assert.ok(routes.length);
  assert.equal(
    routes[0].steps.find((s) => s.mode !== "WALK")?.departure,
    "2026-12-21T19:30:00.000Z",
  );
});
const candidate = (
  id: string,
  support: AnnotatedJourney["connectionSupport"],
  door: number,
  intercity: number,
) =>
  ({
    legs: [{ mode: "train", trainNo: id, from: "A", to: "B" }],
    connectionSupport: support,
    doorDurationMin: door,
    totalDurationMin: intercity,
    totalFare: 100,
    fullyConfirmed: true,
    connections: 0,
  }) as AnnotatedJourney;
test("local reachability changes the selected service before cards are returned", () => {
  const early = candidate("early", "infeasible", 200, 90),
    reachable = candidate("reachable", "supported", 220, 120),
    nearer = candidate("nearer", "supported", 180, 130);
  const ranked = rankDoorJourneys([early, reachable, nearer]);
  assert.equal(ranked?.bestOverall.legs[0].trainNo, "nearer");
  assert.equal(ranked?.fastest.legs[0].trainNo, "nearer");
  assert.equal(ranked?.all.at(-1)?.legs[0].trainNo, "early");
});
test("API validation rejects impossible dates and out-of-range private coordinates", () => {
  assert.equal(
    searchSchema.safeParse({ from: "Delhi", to: "Mumbai", date: "2026-02-31" })
      .success,
    false,
  );
  assert.equal(
    searchSchema.safeParse({
      from: "Delhi",
      to: "Mumbai",
      date: "2026-12-21",
      door: { origin: { label: "Home", lat: 91, lon: 77 } },
    }).success,
    false,
  );
  assert.equal(
    searchSchema.parse({ from: "Delhi", to: "Mumbai", date: "2026-12-21" })
      .maxHubs,
    6,
  );
});

import { freeLocalRoute } from "../../lib/door-to-door/free-provider";
test("wheelchair searches cannot treat unknown vehicle access as accessible", async () => {
  const original = globalThis.fetch,
    base = process.env.LOCAL_TRANSIT_BASE_URL;
  process.env.LOCAL_TRANSIT_BASE_URL = "http://localhost:58081";
  let accessible = false;
  globalThis.fetch = async () =>
    Response.json({
      itineraries: [
        {
          startTime: "2026-12-21T02:00:00Z",
          endTime: "2026-12-21T02:10:00Z",
          duration: 600,
          legs: [
            {
              mode: "BUS",
              from: { name: "A" },
              to: { name: "B" },
              startTime: "2026-12-21T02:00:00Z",
              endTime: "2026-12-21T02:10:00Z",
              duration: 600,
              ...(accessible ? { wheelchairAccessible: "ACCESSIBLE" } : {}),
            },
          ],
        },
      ],
    });
  try {
    const args = [
      { label: "A", lat: 25, lon: 80 },
      { label: "B", lat: 25.01, lon: 80 },
      "2026-12-21T02:00:00Z",
      false,
      { wheelchair: true },
    ] as const;
    assert.equal((await freeLocalRoute(...args)).length, 0);
    accessible = true;
    assert.equal((await freeLocalRoute(...args)).length, 1);
  } finally {
    globalThis.fetch = original;
    if (base === undefined) delete process.env.LOCAL_TRANSIT_BASE_URL;
    else process.env.LOCAL_TRANSIT_BASE_URL = base;
  }
});
