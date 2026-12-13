import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateLiveObservation,
  connectionAtRisk,
} from "../../lib/trips/live-provider";
import {
  runsOnBoardingDate,
  dateAtOffset,
} from "../../lib/journey/service-date";
const expected = {
  serviceId: "12345",
  serviceDate: "2026-12-21",
  stopCode: "KOTA",
};
const now = Date.parse("2026-12-21T12:00:00Z");
const observation = {
  ...expected,
  observedAt: "2026-12-21T11:59:00Z",
  status: "delayed",
  predictedArrival: "2026-12-21T12:15:00Z",
};
test("operational updates must match the service, boarding date, stop and freshness", () => {
  assert.ok(validateLiveObservation(observation, expected, now));
  for (const change of [
    { serviceDate: "2026-12-20" },
    { serviceId: "99999" },
    { stopCode: "NDLS" },
    { observedAt: "2026-12-21T11:30:00Z" },
  ])
    assert.equal(
      validateLiveObservation({ ...observation, ...change }, expected, now),
      null,
    );
});
test("a delayed arrival includes local transfer and processing time in risk checks", () => {
  const live = validateLiveObservation(observation, expected, now)!;
  assert.equal(connectionAtRisk(live, "2026-12-21T13:00:00Z", 50), true);
  assert.equal(connectionAtRisk(live, "2026-12-21T13:30:00Z", 50), false);
});
test("overnight train services use their actual boarding date rather than the search day", () => {
  assert.equal(dateAtOffset("2026-12-31", 1), "2027-01-01");
  assert.equal(runsOnBoardingDate("1000000", "2026-12-20", 25 * 60), true);
  assert.equal(runsOnBoardingDate("0000001", "2026-12-20", 25 * 60), false);
});

import { providerWeekday } from "../../lib/erail/prettify";
test("rail calendar indexing uses the supplied month and a fixed UTC weekday", () => {
  assert.equal(providerWeekday("21", "12", "2026"), 0);
  assert.equal(providerWeekday("01", "01", "2027"), 4);
});

import { canLookupAvailability } from "../../lib/journey/service-date";
test("yearless availability keys cannot confirm past dates or a later year's journey", () => {
  const today = Date.parse("2026-12-14T00:00:00Z");
  assert.equal(canLookupAvailability("2026-12-15", 0, today), true);
  assert.equal(canLookupAvailability("2026-12-13", 0, today), false);
  assert.equal(canLookupAvailability("2027-12-15", 0, today), false);
});

test("captured non-daily train days are Monday-first: 0010101 means Wednesday, Friday, Sunday", () => {
  assert.equal(runsOnBoardingDate("0010101", "2026-12-15", 0), false);
  assert.equal(runsOnBoardingDate("0010101", "2026-12-16", 0), true);
});

import { shiftOperatingDays } from "../../lib/journey/service-date";
test("an overnight same-train split rotates its boarding-day mask", () => {
  assert.equal(shiftOperatingDays("0010101", 1), "1001010");
  assert.equal(
    runsOnBoardingDate(shiftOperatingDays("0010101", 1), "2026-12-16", 25 * 60),
    true,
  );
});

import { nextDepartureOffset } from "../../lib/journey/service-date";
test("connections after a multi-day train anchor departures to the arrival day", () => {
  assert.equal(nextDepartureOffset(2 * 1440 + 600, 660, 30), 2);
  assert.equal(nextDepartureOffset(2 * 1440 + 1430, 20, 30), 3);
});
