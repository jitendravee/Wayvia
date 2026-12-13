import { test } from "node:test";
import assert from "node:assert/strict";
import { getTrainsOnDate } from "../../lib/erail/client";
import { annotateWithAvailability } from "../../lib/availability";
import {
  withProviderObservations,
  type ProviderOutcome,
} from "../../lib/transport/observations";
import type { Leg } from "../../lib/graph/types";
test("a failed timetable lookup is distinguishable from an empty successful search", async () => {
  const original = globalThis.fetch,
    observations: ProviderOutcome[] = [];
  globalThis.fetch = async () => {
    throw new Error("Fixture provider timeout");
  };
  try {
    const result = await withProviderObservations(
      () => getTrainsOnDate("TESTA", "TESTB", "21-12-2026"),
      observations,
    );
    assert.equal(result.success, false);
    assert.equal(observations[0]?.status, "unavailable");
    assert.match(String(result.data), /unknown/);
  } finally {
    globalThis.fetch = original;
  }
});
test("availability keys follow each leg's boarding date; an outage retains the route", async () => {
  const original = globalThis.fetch;
  let body = "";
  const leg = (
    trainNo: string,
    from: string,
    to: string,
    dep: number,
    arr: number,
  ): Leg => ({
    mode: "train",
    trainNo,
    trainName: "Fixture",
    from,
    to,
    departure: "23:00",
    arrival: "02:00",
    travelTime: "03:00",
    depAbsMin: dep,
    arrAbsMin: arr,
    runningDays: "1111111",
    bookingUrl: null,
  });
  const candidate = {
    legs: [
      leg("12345", "A", "B", 1380, 1500),
      leg("54321", "B", "C", 1600, 1800),
    ],
  };
  globalThis.fetch = async (_url, init) => {
    body = String(init?.body);
    return Response.json({ action: "AVL_Data", data: "301^AVL_Response" });
  };
  try {
    const result = await annotateWithAvailability(
      [candidate],
      "2026-12-21",
      "3A",
    );
    assert.match(body, /12345_A_B_3A_GN_21-12/);
    assert.match(body, /54321_B_C_3A_GN_22-12/);
    assert.equal(result[0].totalFare, null);
    globalThis.fetch = async () => {
      throw new Error("Fixture outage");
    };
    const unavailable = await annotateWithAvailability(
      [candidate],
      "2026-12-21",
      "3A",
    );
    assert.equal(unavailable[0].legs.length, 2);
    assert.equal(unavailable[0].fullyConfirmed, false);
    assert.equal(unavailable[0].legs[0].availability, null);
  } finally {
    globalThis.fetch = original;
  }
});

import { discoverStationExtensions } from "../../lib/graph/stationExtensions";
import type { BetweenStationEntry } from "../../lib/erail/prettify";
test("metropolitan train results retain physical boarding and alighting stations in extensions", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Route unavailable in fixture");
  };
  try {
    const entries = [
      {
        train_base: {
          train_no: "fixture-station",
          train_name: "Fixture",
          source_stn_code: "NZM",
          dstn_stn_code: "BDTS",
          from_stn_code: "NZM",
          to_stn_code: "BSR",
          from_time: "16:30",
          to_time: "08:00",
          travel_time: "15:30",
          running_days: "1111111",
        },
      },
    ] as BetweenStationEntry[];
    const candidates = await discoverStationExtensions(entries);
    const extended = candidates.find(
      (c) => c.extensionType === "dest_extension",
    )!;
    assert.ok(extended);
    assert.equal(extended.legs[0].from, "NZM");
    assert.equal(extended.legs[0].deboardingStation, "BSR");
    assert.equal(extended.legs[0].to, "BDTS");
  } finally {
    globalThis.fetch = original;
  }
});
