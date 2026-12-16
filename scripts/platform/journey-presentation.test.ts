import { test } from "node:test";
import assert from "node:assert/strict";
import { buildJourneyMap } from "../../lib/journey/map-model";
import { journeyCardTiming } from "../../lib/journey/presentation";
import type { AnnotatedJourney } from "../../app/types";
const fixture = () =>
  ({
    legs: [
      {
        mode: "train",
        trainNo: "12345",
        trainName: "Fixture",
        from: "BDTS",
        to: "ADI",
        departure: "00:05",
        arrival: "12:00",
        depAbsMin: 5,
        arrAbsMin: 720,
      },
    ],
    totalDurationMin: 715,
    doorDeparture: "2026-12-21T16:54:00Z",
    doorPlan: {
      connections: [],
      stops: [],
      status: "partial",
      generatedAt: "2026-12-14",
      boardingBufferMin: 30,
      notice: "",
    },
  }) as unknown as AnnotatedJourney;
test("partial door routing cannot mix yesterday's access departure with an intercity duration", () => {
  const view = journeyCardTiming(fixture(), "2026-12-22");
  assert.equal(view.isDoorToDoor, false);
  assert.equal(view.departure, "00:05");
  assert.equal(view.durationMin, 715);
  assert.equal(view.fromDate, "2026-12-22");
  assert.equal(view.dayChange, 0);
});
test("a complete door plan displays its actual dates and rollover in IST", () => {
  const journey = fixture();
  journey.doorArrival = "2026-12-22T07:10:00Z";
  journey.doorDurationMin = 856;
  const view = journeyCardTiming(journey, "2026-12-22");
  assert.equal(view.departure, "22:24");
  assert.equal(view.arrival, "12:40");
  assert.equal(view.durationMin, 856);
  assert.equal(view.fromDate, "2026-12-21");
  assert.equal(view.toDate, "2026-12-22");
  assert.equal(view.dayChange, 1);
});
test("the overview distinguishes schematic rail connections from actual local geometry", () => {
  const journey = fixture();
  const geometry: [number, number][] = [
    [18.922, 72.8347],
    [18.94, 72.84],
  ];
  journey.doorPlan!.connections = [
    {
      id: "access",
      kind: "first-mile",
      from: "Home",
      to: "Station",
      status: "planned",
      message: "Fixture",
      evidence: [],
      routes: [
        {
          departure: "2026-12-21T16:54:00Z",
          arrival: "2026-12-21T17:00:00Z",
          durationMin: 6,
          provider: "Fixture",
          attributionUrl: "https://example.com",
          steps: [
            {
              mode: "WALK",
              from: "Home",
              to: "Station",
              departure: "2026-12-21T16:54:00Z",
              arrival: "2026-12-21T17:00:00Z",
              durationMin: 6,
              realtime: false,
              instructions: [],
              geometry,
            },
          ],
        },
      ],
    },
  ];
  const model = buildJourneyMap(journey);
  assert.equal(
    model.segments.find((s) => s.id === "service-0")?.schematic,
    true,
  );
  assert.deepEqual(
    model.segments.find((s) => s.connectionId === "access")?.points,
    geometry,
  );
  assert.equal(
    model.segments.find((s) => s.connectionId === "access")?.schematic,
    false,
  );
  assert.equal(model.focuses[0].label, "To the station");
});
test("missing local geometry is never replaced with an invented mapped route", () => {
  const journey = fixture();
  const model = buildJourneyMap(journey, {
    boardingBufferMin: 30,
    destination: { label: "Destination", lat: 23.0225, lon: 72.5714 },
  });
  assert.equal(model.segments.length, 1);
  assert.equal(model.focuses.length, 0);
  assert.ok(model.markers.some((m) => m.kind === "door"));
  journey.legs[0].from = "NDLS";
  journey.legs[0].boardingStation = "NZM";
  const actual = buildJourneyMap(journey);
  assert.ok(actual.markers.some((m) => m.code === "NZM"));
  assert.ok(!actual.markers.some((m) => m.code === "NDLS"));
});
test("city-only bus legs never acquire railway-station pins as claimed boarding stops", () => {
  const journey = fixture();
  journey.legs[0].mode = "bus";
  journey.legs[0].from = "Mumbai";
  journey.legs[0].to = "Ahmedabad";
  const map = buildJourneyMap(journey);
  assert.equal(map.markers.length, 0);
  assert.equal(map.unmappedServices, 1);
  journey.legs[0].boardingPoint = {
    label: "Selected bus stop",
    lat: 19,
    lon: 73,
  };
  const selected = buildJourneyMap(journey);
  assert.equal(selected.markers.length, 1);
  assert.equal(selected.markers[0].label, "Selected bus stop");
});
