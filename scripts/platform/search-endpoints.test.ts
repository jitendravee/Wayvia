import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchLegs,
  photonEndpoint,
} from "../../lib/journey/search-endpoints";

const feature = (
  properties: Record<string, unknown>,
  coordinates = [72.8346, 18.922],
) => ({
  properties: { countrycode: "IN", osm_type: "W", osm_id: 1, ...properties },
  geometry: { coordinates },
});

test("a landmark supplies both its city and its precise local endpoint", () => {
  const place = photonEndpoint(
    feature({
      name: "Gateway of India",
      city: "Mumbai",
      state: "Maharashtra",
      type: "house",
    }),
  )!;
  assert.equal(place.routeQuery, "Mumbai");
  assert.deepEqual(place.point, {
    label: "Gateway of India, Mumbai, Maharashtra",
    lat: 18.922,
    lon: 72.8346,
  });
});

test("city searches never invent a doorstep from a city centroid", () => {
  const place = photonEndpoint(
    feature({ name: "Mumbai", osm_key: "place", osm_value: "city" }),
  )!;
  assert.equal(place.kind, "city");
  assert.equal(place.routeQuery, "Mumbai");
  assert.equal(place.point, undefined);
});

test("a POI's name and district cannot substitute for administrative city metadata", () => {
  const place = photonEndpoint(
    feature({ name: "New Delhi Hotel", city: "Jaipur", district: "Central" }),
  )!;
  assert.equal(place.routeQuery, "Jaipur");
  const unresolved = photonEndpoint(
    feature({ name: "Mumbai Cafe", district: "Kochrab" }),
  )!;
  assert.equal(unresolved.routeQuery, undefined);
  assert.ok(unresolved.point);
});

test("foreign, malformed and out-of-range features cannot become journey endpoints", () => {
  assert.equal(
    photonEndpoint(feature({ name: "London", countrycode: "GB" })),
    null,
  );
  assert.equal(photonEndpoint(feature({ name: "Bad" }, [NaN, 18])), null);
  assert.equal(photonEndpoint(feature({ name: "Bad" }, [72, 95])), null);
  assert.equal(photonEndpoint(feature({})), null);
});

test("a via city preserves the outer destination and each onward departure date", () => {
  assert.deepEqual(
    buildSearchLegs("Mumbai", "Delhi", "2026-12-22", [
      { to: "Ahmedabad", date: "2026-12-23" },
      { to: "Jaipur", date: "2026-12-24" },
    ]),
    [
      { from: "Mumbai", to: "Ahmedabad", date: "2026-12-22" },
      { from: "Ahmedabad", to: "Jaipur", date: "2026-12-23" },
      { from: "Jaipur", to: "Delhi", date: "2026-12-24" },
    ],
  );
});
