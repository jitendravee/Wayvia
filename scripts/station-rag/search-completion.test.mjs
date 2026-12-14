import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchTrainFares } from "../../lib/erail/fare.ts";
import { readSearchStream, SearchStreamError } from "../../lib/journey/searchStream.ts";
import { rankJourneys } from "../../lib/score.ts";

const fareHtml = '<table class="tableSingleFare"><tr><th></th><th>3A</th></tr><tr><td>General</td><td>1,500</td></tr></table>';
const legs = (prefix, count) => Array.from({ length: count }, (_, i) => ({ trainNo: `${prefix}${i}`, from: "NDLS", to: "BCT" }));

test("1035 available legs cannot create an unbounded fare-page queue", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(fareHtml); };
  try {
    const tables = await fetchTrainFares(legs("limit-", 1035), 5);
    assert.equal(calls, 20); assert.equal(tables.size, 20);
  } finally { globalThis.fetch = original; }
});
test("stalled fare requests abort together at the overall budget", async () => {
  const original = globalThis.fetch;
  const signals = [];
  globalThis.fetch = async (_url, init) => new Promise((_, reject) => {
    signals.push(init.signal);
    if (init.signal.aborted) reject(init.signal.reason);
    else init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
  });
  try {
    const started = Date.now();
    const tables = await fetchTrainFares(legs("timeout-", 1035), 5, { budgetMs: 40 });
    assert.equal(tables.size, 0); assert.equal(signals.length, 5);
    assert.ok(signals.every((s) => s.aborted)); assert.ok(Date.now() - started < 1000);
  } finally { globalThis.fetch = original; }
});
test("cached fare tables remain usable with no additional network budget", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(fareHtml); };
  try {
    const requests = legs("cache-", 2);
    await fetchTrainFares(requests);
    const tables = await fetchTrainFares(requests, 5, { budgetMs: 0 });
    assert.equal(calls, 2); assert.equal(tables.size, 2);
    assert.equal(tables.values().next().value[0].general, 1500);
  } finally { globalThis.fetch = original; }
});
function stream(chunks) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(encoder.encode(chunk)); c.close(); } }));
}
test("server errors propagate instead of being swallowed by JSON parsing", async () => {
  await assert.rejects(readSearchStream(stream(['data: {"error":"Fare provider failed"}\n\n']), () => {}), SearchStreamError);
});
test("completion is delivered even when split across chunks, CRLF, or without final separator", async () => {
  const progress = [];
  const result = await readSearchStream(stream(['data: {"step":3,"detail":"Fares"}\r\n\r', '\ndata: {"complete":true,"res', 'ult":{"from":"NDLS","results":null}}']), (step) => progress.push(step));
  assert.equal(result.from, "NDLS"); assert.deepEqual(progress, [3]);
});
test("truncated streams allow one standard-search fallback, malformed frames do not hide completion", async () => {
  assert.equal(await readSearchStream(stream(['data: {"step":3}\n\n']), () => {}), null);
  const result = await readSearchStream(stream(['data: invalid\n\ndata: {"complete":true,"result":{"results":null}}\n\n']), () => {});
  assert.equal(result.results, null);
});

test("ranking 130,000 distinct candidates avoids quadratic deduplication and spread limits", () => {
  const journeys = Array.from({ length: 130000 }, (_, i) => ({ legs: [{ trainNo: String(i) }], totalDurationMin: 600 + i, totalFare: 1500, connections: 0, fullyConfirmed: true, hasBlockedLeg: false }));
  const ranked = rankJourneys(journeys);
  assert.equal(ranked.all.length, 130000);
  assert.equal(ranked.bestOverall, journeys[0]);
  assert.deepEqual(ranked.alternatives.map((j) => j.legs[0].trainNo), ["1", "2", "3", "4"]);
});
test("alternative selection preserves ordered-service equality and skips duplicate routes", () => {
  const make = (ids) => ({ legs: ids.map((trainNo) => ({ trainNo })), totalDurationMin: 600, totalFare: 1500, connections: ids.length - 1, fullyConfirmed: true, hasBlockedLeg: false });
  const direct = make(["0"]), first = make(["1", "2"]), duplicate = make(["1", "2"]), reversed = make(["2", "1"]);
  assert.deepEqual(rankJourneys([direct, first, duplicate, reversed]).alternatives, [first, reversed]);
});
