import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newRecord, putRecord, readRecord } from "../../lib/platform/store";
import { updateTrip, selectTrip } from "../../lib/trips/service";
import { journeyIdentity } from "../../lib/journey/unified";
import type { AnnotatedJourney } from "../../app/types";
import type { SearchJob } from "../../lib/platform/searches";
test("saved searches and trips are owner-bound, durable, and reject concurrent revisions", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wayvaya-test-"));
  const oldDir = process.env.WAYVAYA_DATA_DIR,
    oldDB = process.env.DATABASE_URL;
  process.env.WAYVAYA_DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  try {
    const journey = {
      legs: [
        {
          mode: "train",
          trainNo: "12345",
          trainName: "Fixture",
          from: "A",
          to: "B",
          depAbsMin: 500,
          arrAbsMin: 600,
          fare: 100,
          source: "live",
        },
      ],
      fullyConfirmed: true,
      totalFare: 100,
      totalDurationMin: 100,
      connections: 0,
    } as AnnotatedJourney;
    journey.journeyId = journeyIdentity(journey);
    const job = newRecord<SearchJob>("search", "alice", {
      status: "complete",
      input: {
        from: "A",
        to: "B",
        date: "2026-12-21",
        travelClass: "3A",
        quota: "GN",
        maxHubs: 6,
        maxConnections: 1,
        page: 1,
        pageSize: 10,
        modes: ["train"],
      },
      events: [],
      result: {
        from: "A",
        to: "B",
        date: "2026-12-21",
        results: {
          all: [journey],
          bestOverall: journey,
          fastest: journey,
          easiest: journey,
        } as never,
      },
    });
    await putRecord(job);
    assert.equal(await readRecord(job.id, "bob"), null);
    await assert.rejects(
      () =>
        selectTrip("bob", { searchId: job.id, journeyId: journey.journeyId }),
      /not found/,
    );
    const selected = await selectTrip("alice", {
      searchId: job.id,
      journeyId: journey.journeyId,
    });
    assert.equal(selected.value.state, "booking_pending");
    assert.deepEqual(selected.value.tickets, {});
    const confirmed = await updateTrip(selected, {
      version: selected.version,
      action: "confirm-ticket",
      legIndex: 0,
    });
    assert.equal(confirmed.value.state, "ready");
    await assert.rejects(
      () =>
        updateTrip(selected, {
          version: selected.version,
          action: "confirm-ticket",
          legIndex: 0,
        }),
      /CONFLICT/,
    );
    const boarded = await updateTrip(confirmed, {
      version: confirmed.version,
      action: "board",
    });
    assert.equal(boarded.value.state, "on_leg");
    const alighted = await updateTrip(boarded, {
      version: boarded.version,
      action: "alight",
    });
    assert.equal(alighted.value.state, "transferring");
    const completed = await updateTrip(alighted, {
      version: alighted.version,
      action: "complete",
    });
    assert.equal(completed.value.state, "completed");
    assert.equal(
      (await readRecord(completed.id, "alice"))?.version,
      completed.version,
    );
  } finally {
    if (oldDB === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDB;
    if (oldDir === undefined) delete process.env.WAYVAYA_DATA_DIR;
    else process.env.WAYVAYA_DATA_DIR = oldDir;
    await rm(dir, { recursive: true, force: true });
  }
});

import { executeSearch } from "../../lib/platform/searches";
test("a queued worker can resume a persisted search left running after a restart", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wayvaya-resume-"));
  const oldDir = process.env.WAYVAYA_DATA_DIR,
    oldDB = process.env.DATABASE_URL;
  process.env.WAYVAYA_DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  try {
    const input = {
      from: "A",
      to: "B",
      date: "2026-12-21",
      travelClass: "3A",
      quota: "GN",
      maxHubs: 6,
      maxConnections: 1 as const,
      page: 1,
      pageSize: 10,
      modes: ["train" as const],
    };
    const record = await putRecord(
      newRecord<SearchJob>("search", "owner", {
        status: "running",
        input,
        events: [],
      }),
    );
    await executeSearch(record.id, "owner", async () => ({
      from: "A",
      to: "B",
      date: input.date,
      results: null,
    }));
    const resumed = await readRecord<SearchJob>(record.id, "owner");
    assert.equal(resumed?.value.status, "complete");
    assert.equal(resumed?.value.result?.searchId, record.id);
  } finally {
    if (oldDB === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDB;
    if (oldDir === undefined) delete process.env.WAYVAYA_DATA_DIR;
    else process.env.WAYVAYA_DATA_DIR = oldDir;
    await rm(dir, { recursive: true, force: true });
  }
});

import { failInterruptedSearch } from "../../lib/platform/searches";
test("an interrupted search is marked failed without overwriting a completed search or another owner", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wayvaya-interrupted-")),
    oldDir = process.env.WAYVAYA_DATA_DIR,
    oldDB = process.env.DATABASE_URL;
  process.env.WAYVAYA_DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  try {
    const input = {
      from: "A",
      to: "B",
      date: "2026-12-22",
      travelClass: "3A",
      quota: "GN",
      maxHubs: 6,
      maxConnections: 1 as const,
      page: 1,
      pageSize: 10,
      modes: ["train" as const],
    };
    const running = await putRecord(
      newRecord<SearchJob>("search", "owner", {
        status: "running",
        input,
        events: [],
      }),
    );
    await failInterruptedSearch(running.id, "someone-else", "Wrong owner");
    assert.equal(
      (await readRecord<SearchJob>(running.id, "owner"))?.value.status,
      "running",
    );
    await failInterruptedSearch(running.id, "owner", "Worker stopped");
    assert.equal(
      (await readRecord<SearchJob>(running.id, "owner"))?.value.error,
      "Worker stopped",
    );
    const complete = await putRecord(
      newRecord<SearchJob>("search", "owner", {
        status: "complete",
        input,
        events: [],
        result: { from: "A", to: "B", date: input.date, results: null },
      }),
    );
    await failInterruptedSearch(complete.id, "owner", "Late timeout");
    assert.equal(
      (await readRecord<SearchJob>(complete.id, "owner"))?.value.status,
      "complete",
    );
  } finally {
    if (oldDB === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDB;
    if (oldDir === undefined) delete process.env.WAYVAYA_DATA_DIR;
    else process.env.WAYVAYA_DATA_DIR = oldDir;
    await rm(dir, { recursive: true, force: true });
  }
});
