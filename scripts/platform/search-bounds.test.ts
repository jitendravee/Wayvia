import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectRailConnections,
  type RailTemplate,
  type CombinationStats,
} from "../../lib/graph/rail-combinations";
import { searchEventStream } from "../../lib/platform/search-events";
import {
  readSearchStream,
  SearchStreamError,
} from "../../lib/journey/searchStream";
import type { SearchJob } from "../../lib/platform/searches";
const templates = (
  prefix: string,
  count: number,
  departure: string,
  from: string,
  to: string,
): RailTemplate[] =>
  Array.from({ length: count }, (_, i) => ({
    mode: "train",
    trainNo: `${prefix}${i}`,
    trainName: prefix,
    from,
    to,
    departure,
    arrival: "00:00",
    travelTime: "01:00",
    runningDays: "1111111",
    bookingUrl: null,
  }));
test("millions of potential train combinations stay bounded and yield to timers", async () => {
  const groups = [
    {
      hub: "B",
      hub2: "C",
      stages: [
        templates("first", 150, "00:00", "A", "B"),
        templates("middle", 150, "02:00", "B", "C"),
        templates("last", 150, "04:00", "C", "D"),
      ],
    },
  ];
  let stats: CombinationStats | undefined,
    ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  try {
    const candidates = await collectRailConnections(
      groups,
      "2026-12-22",
      30,
      480,
      { maxCandidates: 2000, maxExpansions: 5000, onStats: (s) => (stats = s) },
    );
    assert.equal(candidates.length, 2000);
    assert.equal(stats?.limited, true);
    assert.ok(stats!.examined <= 5000);
    assert.equal(new Set(candidates.map((c) => c.legs[0].trainNo)).size, 150);
    assert.ok(new Set(candidates.map((c) => c.legs[1].trainNo)).size > 100);
    assert.ok(new Set(candidates.map((c) => c.legs[2].trainNo)).size > 100);
    assert.ok(
      ticks > 0,
      "route expansion must allow timer and cancellation work to run",
    );
  } finally {
    clearInterval(timer);
  }
});
test("invalid connections count toward the computation budget instead of scanning forever", async () => {
  const impossible = templates("invalid", 100, "02:00", "B", "C").map((l) => ({
    ...l,
    runningDays: "0000000",
  }));
  let stats: CombinationStats | undefined;
  const result = await collectRailConnections(
    [
      {
        hub: "B",
        stages: [templates("first", 100, "00:00", "A", "B"), impossible],
      },
    ],
    "2026-12-22",
    30,
    480,
    { maxExpansions: 1000, onStats: (s) => (stats = s) },
  );
  assert.equal(result.length, 0);
  assert.equal(stats?.examined, 1000);
  assert.equal(stats?.limited, true);
});
test("small connection tables exhaust exactly, retain each service combination and report complete exploration", async () => {
  let stats: CombinationStats | undefined;
  const result = await collectRailConnections(
    [
      {
        hub: "B",
        stages: [
          templates("first", 2, "23:00", "A", "B"),
          templates("last", 3, "01:00", "B", "C"),
        ],
      },
    ],
    "2026-12-22",
    30,
    480,
    { onStats: (s) => (stats = s) },
  );
  assert.equal(result.length, 6);
  assert.equal(stats?.limited, false);
  assert.ok(result.every((c) => c.legs[1].depAbsMin === 1500));
  assert.equal(
    new Set(result.map((c) => c.legs.map((l) => l.trainNo).join("|"))).size,
    6,
  );
});
const job = (status: SearchJob["status"]): SearchJob => ({
  status,
  input: {
    from: "A",
    to: "B",
    date: "2026-12-22",
    travelClass: "3A",
    quota: "GN",
    maxHubs: 10,
    maxConnections: 2,
    page: 1,
    pageSize: 10,
    modes: ["train"],
  },
  events: [],
});
test("a progress stream rotation is reconnectable rather than a failed search", async () => {
  const response = new Response(
    searchEventStream(
      async () => job("running"),
      new AbortController().signal,
      { durationMs: 5, pollMs: 1 },
    ),
  );
  assert.equal(await readSearchStream(response, () => {}), null);
});
test("progress stream completion returns results and real job failure remains terminal", async () => {
  const complete = job("complete");
  complete.result = { from: "A", to: "B", date: "2026-12-22", results: null };
  assert.equal(
    (
      await readSearchStream(
        new Response(
          searchEventStream(async () => complete, new AbortController().signal),
        ),
        () => {},
      )
    )?.from,
    "A",
  );
  const failed = job("failed");
  failed.error = "Provider failed";
  await assert.rejects(
    readSearchStream(
      new Response(
        searchEventStream(async () => failed, new AbortController().signal),
      ),
      () => {},
    ),
    SearchStreamError,
  );
});
test("a temporary progress-store failure requests reconnect without discarding the saved job", async () => {
  const stream = searchEventStream(async () => {
    throw new Error("Temporary store interruption");
  }, new AbortController().signal);
  assert.equal(await readSearchStream(new Response(stream), () => {}), null);
});

import { plannedJourney } from "../../lib/query/plannedJourney";
test("a rotated stream polls the same search ID, forwards progress, and never starts a second job", async () => {
  const original = globalThis.fetch;
  let posts = 0,
    polls = 0;
  const progress: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === "/api/v1/session") return Response.json({ ok: true });
    if (url === "/api/v1/journey-searches" && init?.method === "POST") {
      posts++;
      return Response.json({ id: "same-search", eventsUrl: "/events" });
    }
    if (url === "/events") return new Response('data: {"reconnect":true}\n\n');
    assert.equal(url, "/api/v1/journey-searches/same-search");
    polls++;
    if (polls === 1)
      return Response.json({
        status: "running",
        progress: { step: 3, detail: "Checking seats", at: "one" },
      });
    return Response.json({
      status: "complete",
      result: {
        from: "Mumbai",
        to: "Ahmedabad",
        date: "2026-12-22",
        results: null,
      },
    });
  };
  try {
    assert.equal(
      (
        await plannedJourney({}, undefined, (_s, detail) =>
          progress.push(detail || ""),
        )
      ).to,
      "Ahmedabad",
    );
    assert.equal(posts, 1);
    assert.equal(polls, 2);
    assert.deepEqual(progress, ["Checking seats"]);
  } finally {
    globalThis.fetch = original;
  }
});

import { railEndpointMatchesPlace } from "../../lib/journey/rail-endpoints";
import type { Place } from "../../lib/places/model";
test("a Mumbai–Ahmedabad search cannot present Vadodara as the destination city", () => {
  const place = (code: string): Place => ({
    id: code,
    name: code,
    normalizedName: code,
    latitude: 0,
    longitude: 0,
    hasCoords: false,
    type: "city",
    isHub: false,
    railway: { stations: [{ code, name: code }] },
  });
  assert.equal(railEndpointMatchesPlace("BRC", place("ADI")), false);
  assert.equal(railEndpointMatchesPlace("CYI", place("ADI")), false);
  assert.equal(railEndpointMatchesPlace("CLDY", place("ADI")), true);
  assert.equal(railEndpointMatchesPlace("ADI", place("ADI")), true);
  assert.equal(railEndpointMatchesPlace("BDTS", place("MMCT")), true);
});
