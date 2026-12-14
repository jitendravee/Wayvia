import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveEndpoint,
  searchEndpoints,
} from "../../lib/journey/endpoint-lookup";

test("endpoint lookup preserves directory fallbacks and deduplicates concurrent geocoder requests", async () => {
  const original = globalThis.fetch;
  const oldUrl = process.env.PHOTON_URL;
  process.env.PHOTON_URL = "http://127.0.0.1:2322";
  let requests = 0;
  let fail = false;
  let centroidOnly = false;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.hostname !== "127.0.0.1") return new Response("[]");
    if (url.pathname === "/reverse")
      assert.equal(url.searchParams.has("countrycode"), false);
    requests++;
    if (fail) throw new Error("Provider offline");
    return Response.json({
      features: [
        {
          properties: {
            countrycode: "IN",
            name: "Nearby address",
            city: "Mumbai",
            ...(centroidOnly ? { type: "city" } : {}),
          },
          geometry: { coordinates: [72.835, 18.922] },
        },
      ],
    });
  };
  try {
    const [first, second] = await Promise.all([
      searchEndpoints("Cache test landmark"),
      searchEndpoints("Cache test landmark"),
    ]);
    assert.deepEqual(first, second);
    assert.equal(requests, 1);
    await searchEndpoints("Cache test landmark");
    assert.equal(requests, 1);

    fail = true;
    const fallback = await searchEndpoints("Mumbai");
    assert.match(fallback.notice!, /unavailable/);
    assert.ok(
      fallback.places.some(
        (p) => p.kind === "city" && p.routeQuery === "Mumbai" && !p.point,
      ),
    );
    const beforeCodeLookup = requests;
    assert.ok(
      (await searchEndpoints("JP")).places.some((p) => p.routeQuery === "JP"),
    );
    assert.equal(
      requests,
      beforeCodeLookup,
      "two-character station codes do not consume geocoder requests",
    );

    fail = false;
    const point = {
      label: "Current location",
      lat: 18.9219661,
      lon: 72.8345657,
    };
    const resolved = await resolveEndpoint(point);
    assert.equal(resolved.routeQuery, "Mumbai");
    assert.equal(resolved.point?.lat, point.lat);
    assert.equal(resolved.point?.lon, point.lon);
    centroidOnly = true;
    await assert.rejects(resolveEndpoint(point), /identify this place’s city/);
  } finally {
    globalThis.fetch = original;
    if (oldUrl === undefined) delete process.env.PHOTON_URL;
    else process.env.PHOTON_URL = oldUrl;
  }
});
