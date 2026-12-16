import { test } from "node:test";
import assert from "node:assert/strict";
import captured from "./fixtures/ixigo-v3.json";
import {
  mapIxigoServiceToLeg,
  setIxigoCityId,
} from "../../lib/providers/ixigo/mapResponse";
import { ixigoBusProvider } from "../../lib/providers/ixigoBus";

test("captured v3 bus timing uses the displayed IST arrival, not its 330-minute-shifted arrival epoch", () => {
  setIxigoCityId("Mumbai", 4);
  setIxigoCityId("Ahmedabad", 242);
  const first = mapIxigoServiceToLeg(
    captured.services[0],
    "Mumbai",
    "Ahmedabad",
    "2026-12-22",
  )!;
  assert.equal(first.departure, "23:45");
  assert.equal(first.arrival, "10:05");
  assert.equal(first.arrAbsMin - first.depAbsMin, 620);
  assert.equal(first.arrAbsMin, 1440 + 605);
  assert.match(first.bookingUrl!, /\/2026-12-22\/O$/);
  assert.equal(first.precomputed?.fare, 2200);
});

test("one remaining bus seat is available, missing counts are unknown, and stale dates/timing conflicts are rejected", () => {
  const service = structuredClone(captured.services[0]);
  service.seatStats.availableSeats = 1;
  assert.equal(
    mapIxigoServiceToLeg(service, "Mumbai", "Ahmedabad", "2026-12-22")!
      .precomputed?.availability?.category,
    "AVAILABLE",
  );
  const withoutSeats = { ...service, seatStats: undefined };
  assert.equal(
    mapIxigoServiceToLeg(withoutSeats, "Mumbai", "Ahmedabad", "2026-12-22")!
      .precomputed?.availability?.category,
    "UNKNOWN",
  );
  assert.equal(
    mapIxigoServiceToLeg(service, "Mumbai", "Ahmedabad", "2026-12-23"),
    null,
  );
  service.timings.arriveTimeTwfFormat = "11:00";
  assert.equal(
    mapIxigoServiceToLeg(service, "Mumbai", "Ahmedabad", "2026-12-22"),
    null,
  );
});

test("bus discovery works without the old flag, sends the observed v3 contract, and rejects a wrong route/date", async () => {
  const original = globalThis.fetch;
  const oldFlag = process.env.BUS_SEARCH_ENABLED;
  delete process.env.BUS_SEARCH_ENABLED;
  let wrongDate = false,
    searches = 0;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.includes("autocompleter"))
      return Response.json([
        {
          id: url.searchParams.get("s") === "Mumbai" ? 4 : 242,
          label: url.searchParams.get("s"),
          alias_type: "City",
          stn_rfn: 1,
        },
      ]);
    if (url.pathname === "/buslist/v3/services") {
      searches++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.jdate, "2026-12-22");
      assert.equal(body.version, "105");
      assert.equal(body.sourceid, 4);
      assert.equal(body.destinationid, 242);
      return Response.json({
        ...captured,
        services: captured.services.map((s, i) =>
          i
            ? s
            : { ...s, filters: { boardingPoints: [10], droppingPoints: [20] } },
        ),
        boardingPointList: [
          { filterID: 10, filterName: "Fixture boarding" },
          { filterID: 11, filterName: "Other service stop" },
        ],
        droppingPointList: [{ filterID: 20, filterName: "Fixture drop-off" }],
        ...(wrongDate ? { journeyDate: "2026-12-23" } : {}),
      });
    }
    return new Response("[]");
  };
  try {
    const legs = await ixigoBusProvider.search(
      "Mumbai",
      "Ahmedabad",
      "2026-12-22",
    );
    assert.equal(legs.length, 2);
    assert.deepEqual(legs[0].busStopOptions, {
      boarding: ["Fixture boarding"],
      alighting: ["Fixture drop-off"],
    });
    assert.ok(
      legs.every(
        (l) => l.source === "live" && l.precomputed?.availability?.observedAt,
      ),
    );
    wrongDate = true;
    await assert.rejects(
      ixigoBusProvider.search("Mumbai", "Ahmedabad", "2026-12-22"),
      /route\/date mismatch/,
    );
    assert.equal(
      searches,
      2,
      "subsequent searches recheck seats instead of replaying cached observations",
    );
  } finally {
    globalThis.fetch = original;
    if (oldFlag === undefined) delete process.env.BUS_SEARCH_ENABLED;
    else process.env.BUS_SEARCH_ENABLED = oldFlag;
  }
});
