import { test } from "node:test";
import assert from "node:assert/strict";
import { atMinute, planDoorJourney } from "../../lib/door-to-door/planner.ts";
import { validRequest, validPoint } from "../../lib/door-to-door/validation.ts";
import { localBusRoutes } from "../../lib/door-to-door/gtfs.ts";
import { normalizeRoutes } from "../../lib/door-to-door/free-provider.ts";

const p = (label, lat = 28.64, lon = 77.22) => ({ label, lat, lon });
const leg = (extra = {}) => ({ mode: "train", from: "NDLS", to: "BCT", trainNo: "12952", trainName: "Test service", depAbsMin: 480, arrAbsMin: 1500, ...extra });
const request = (legs = [leg()], extra = {}) => ({ date: "2026-12-20", legs, preferences: { boardingBufferMin: 30, origin: p("Home"), destination: p("Hotel") }, ...extra });
const makeDeps = (overrides = {}) => ({ now: () => new Date("2026-12-13T00:00:00Z"), resolveStop: async (l, side, key, override) => ({ key, code: l[side], label: l[side], point: override || p(l[side]), precision: "station", evidence: [] }), route: async (_from, _to, time, arriveBy) => {
  const t = Date.parse(time), start = arriveBy ? t - 1800000 : t;
  return [{ departure: new Date(start).toISOString(), arrival: new Date(start + 1800000).toISOString(), durationMin: 30, steps: [], provider: "test", attributionUrl: "https://example.com" }];
}, ...overrides });

test("first mile uses actual boarding station and arrive-by buffer; last mile crosses midnight in IST", async () => {
  const plan = await planDoorJourney(request([leg({ boardingStation: "NZM" })]), makeDeps({ resolveStop: async (l, side, key) => ({ key, code: side === "from" ? l.boardingStation || l.from : l.to, label: side === "from" ? l.boardingStation || l.from : l.to, point: p(key), precision: "station", evidence: [] }) }));
  assert.equal(plan.connections[0].to, "NZM");
  assert.equal(plan.connections[0].arriveBy, "2026-12-20T02:00:00.000Z");
  assert.equal(plan.connections.at(-1).earliestDeparture, "2026-12-20T19:40:00.000Z");
  assert.equal(plan.status, "planned");
});
test("bus-to-train routing rejects a connection that fits the old buffer but not actual local travel", async () => {
  const calls = [];
  const plan = await planDoorJourney(request([leg({ mode: "bus", arrAbsMin: 600 }), leg({ from: "BCT", depAbsMin: 660, arrAbsMin: 1500 })], { preferences: { boardingBufferMin: 30, includeFirstMile: false, includeLastMile: false } }), makeDeps({ route: async (...args) => { calls.push(args); return [{ departure: args[2], arrival: atMinute("2026-12-20", 650), durationMin: 40, steps: [], provider: "test", attributionUrl: "https://example.com" }]; } }));
  assert.equal(calls.length, 1, "matching city names do not collapse bus-to-train transfer");
  assert.equal(plan.connections[0].status, "infeasible");
  assert.equal(plan.status, "infeasible");
});
test("unknown bus stops block local routing instead of substituting a city centroid", async () => {
  let calls = 0;
  const plan = await planDoorJourney(request([leg({ mode: "bus" })]), makeDeps({ resolveStop: async (l, side, key) => ({ key, code: l[side], label: l[side], precision: "unknown", evidence: [] }), route: async () => { calls++; return []; } }));
  assert.equal(calls, 0); assert.equal(plan.status, "partial");
});
test("same-train split stays on board; a real same-station change retains boarding time checks", async () => {
  const legs = [leg({ to: "JP", arrAbsMin: 600 }), leg({ from: "JP", depAbsMin: 605, arrAbsMin: 900, isSameTrainSplit: true })];
  const prefs = { boardingBufferMin: 30, includeFirstMile: false, includeLastMile: false };
  assert.equal((await planDoorJourney(request(legs, { preferences: prefs }), makeDeps())).connections[0].status, "stay-on-board");
  legs[1].isSameTrainSplit = false;
  assert.equal((await planDoorJourney(request(legs, { preferences: prefs }), makeDeps())).connections[0].status, "infeasible");
});
test("mock and gap legs never produce a reliable local timing plan", async () => {
  const plan = await planDoorJourney(request([leg({ source: "mock" })]), makeDeps({ route: async () => { throw new Error("must not call"); } }));
  assert.equal(plan.status, "partial"); assert.ok(plan.connections.every((c) => c.routes.length === 0));
});
test("local failure and partial multi-city boundaries do not destroy intercity results", async () => {
  const plan = await planDoorJourney(request([leg()], { preferences: { boardingBufferMin: 30, includeFirstMile: false } }), makeDeps({ route: async () => { throw new Error("offline"); } }));
  assert.equal(plan.connections.length, 1); assert.equal(plan.connections[0].kind, "last-mile"); assert.equal(plan.status, "partial");
});
test("invalid dates, coordinates and malformed overrides fail validation", () => {
  assert.equal(validRequest(request()), true);
  for (const date of ["2026-13-20", "2026-02-31", "invalid"]) assert.equal(validRequest(request(undefined, { date })), false);
  assert.equal(validPoint(p("bad", 999)), false);
  assert.equal(validRequest(request(undefined, { overrides: { "9-from": p("wrong") } })), false);
});
const feed = { source: "https://example.com/gtfs", publisher: "Test operator", retrievedAt: "2026-12-13T00:00:00Z", stops: { a: { name: "Origin stop", lat: 28.64, lon: 77.22 }, b: { name: "Destination stop", lat: 28.65, lon: 77.22 } }, patterns: [{ line: "42", headsign: "Destination", stops: [["a", 0, 0], ["b", 600, 600]], departures: [[8 * 3600, "S"]] }], calendar: [{ service_id: "S", monday: "1", start_date: "20260101", end_date: "20261231" }], exceptions: [] };
test("GTFS bus routing respects service dates, exceptions and boarding direction", () => {
  const from = p("Home"), to = p("Destination", 28.65);
  const routes = localBusRoutes(feed, from, to, "2026-12-21T03:30:00Z", true);
  assert.equal(routes[0].steps[1].line, "42"); assert.equal(routes[0].steps[1].realtime, false);
  assert.equal(routes[0].steps[1].from, "Origin stop"); assert.equal(routes[0].steps[1].to, "Destination stop");
  assert.deepEqual(localBusRoutes(feed, from, to, "2026-12-20T03:30:00Z", true), []);
  assert.deepEqual(localBusRoutes({ ...feed, exceptions: [{ service_id: "S", date: "20261221", exception_type: "2" }] }, from, to, "2026-12-21T03:30:00Z", true), []);
  assert.deepEqual(localBusRoutes(feed, to, from, "2026-12-21T03:30:00Z", true), []);
});
test("GTFS supports 25-hour service times on the previous service day", () => {
  const overnight = { ...feed, patterns: [{ ...feed.patterns[0], departures: [[25 * 3600, "S"]] }] };
  assert.equal(localBusRoutes(overnight, p("Home"), p("Destination", 28.65), "2026-12-21T20:30:00Z", true)[0].steps[1].departure, "2026-12-21T19:30:00.000Z");
});
test("free router preserves actual route numbers, dated steps and real-time flags", () => {
  const routes = normalizeRoutes({ itineraries: [{ startTime: "2026-12-20T02:00:00Z", endTime: "2026-12-20T02:10:00Z", duration: 600, legs: [{ mode: "BUS", from: { name: "A" }, to: { name: "B" }, routeShortName: "42", startTime: "2026-12-20T02:00:00Z", endTime: "2026-12-20T02:10:00Z", duration: 600, realTime: false }] }] });
  assert.equal(routes[0].steps[0].line, "42"); assert.equal(routes[0].steps[0].realtime, false);
});
