import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { readDatabaseFeeds } from "../../lib/transit/database-feeds";
import { readLocalFeeds } from "../../lib/door-to-door/local-feed";
import { regionalRoutes } from "../../lib/door-to-door/regional-router";

test("a file-free deployment restores calendars, exceptions and actual bus trips from PostgreSQL", async () => {
  let connections = 0;
  const queries: string[] = [];
  const header = {
    id: "fixture-bus",
    source: "https://operator.example/schedule",
    publisher: "Fixture operator",
    retrievedAt: "2026-12-16",
    calendar: [
      {
        service_id: "daily",
        start_date: "20260101",
        end_date: "20261231",
        monday: "1",
        tuesday: "1",
        wednesday: "1",
        thursday: "1",
        friday: "1",
        saturday: "1",
        sunday: "1",
      },
    ],
    exceptions: [],
  };
  const client = {
    release() {},
    async query(sql: string) {
      queries.push(sql);
      if (sql.includes("source_versions"))
        return {
          rows: [
            {
              source_id: "fixture-bus",
              metadata: { enabled: true, feedMetadata: header },
            },
          ],
          rowCount: 1,
        };
      if (sql.includes("transit_stops"))
        return {
          rows: [
            {
              external_id: "door",
              attributes: { name: "Door bus stop", lat: 19, lon: 73 },
            },
            {
              external_id: "station",
              attributes: {
                name: "Railway station bus stop",
                lat: 19.02,
                lon: 73,
              },
            },
          ],
          rowCount: 2,
        };
      if (sql.includes("transit_patterns"))
        return {
          rows: [
            {
              pattern: {
                line: "42",
                headsign: "Railway station",
                mode: "BUS",
                stops: [
                  ["door", 0, 0],
                  ["station", 1200, 1200],
                ],
                departures: [[28800, "daily", "trip-42"]],
              },
            },
          ],
          rowCount: 1,
        };
      return { rows: [], rowCount: 0 };
    },
  };
  const pool = {
    async connect() {
      connections++;
      return client;
    },
  } as unknown as Pool;
  const [a, b] = await Promise.all([
    readDatabaseFeeds(pool),
    readDatabaseFeeds(pool),
  ]);
  assert.deepEqual(a, b);
  assert.equal(connections, 1);
  assert.match(queries[0], /REPEATABLE READ READ ONLY/);
  assert.equal(queries.at(-1), "COMMIT");
  const feeds = await readLocalFeeds({
    root: "/tmp/wayvaya-nonexistent-gtfs-fixture",
    databaseFeeds: () => readDatabaseFeeds(pool),
  });
  assert.equal(feeds.length, 1);
  const routes = regionalRoutes(
    feeds[0],
    { label: "Home", lat: 19, lon: 73 },
    { label: "Station", lat: 19.02, lon: 73 },
    "2026-12-22T07:55:00+05:30",
    false,
    { maxTransfers: 1, maxWalkM: 500 },
  );
  assert.ok(
    routes.some((r) =>
      r.steps.some((s) => s.mode === "BUS" && s.line === "42"),
    ),
  );
  assert.ok(routes.every((r) => r.steps.every((s) => !s.realtime)));
});
