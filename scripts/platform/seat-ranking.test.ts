import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rankJourneys,
  journeySeatStatus,
  summarizeSeats,
  journeySignature,
  buildNarrative,
  type JourneySort,
} from "../../lib/score";
import { rankDoorJourneys } from "../../lib/journey/door-ranking";
import { shortlistDoorCandidates } from "../../lib/journey/unified";
import {
  buildLeadList,
  applyFilters,
  DEFAULT_FILTERS,
} from "../../app/components/filters";
import { buildMapOverview } from "../../lib/mapOverview";
import {
  fetchAvailability,
  parseAvlResponse,
  type AvlStatusCategory,
} from "../../lib/erail/avl";
import {
  annotateWithAvailability,
  type AnnotatedJourney,
} from "../../lib/availability";
import { todayIso } from "../../lib/date";
import {
  dateAtOffset,
  isFutureDeparture,
} from "../../lib/journey/service-date";

function journey(
  id: string,
  categories: (AvlStatusCategory | null)[],
  options: Partial<AnnotatedJourney> = {},
): AnnotatedJourney {
  const legs = categories.map((category, i) => ({
    mode: "train" as const,
    trainNo: `${id}-${i}`,
    trainName: id,
    from: `S${i}`,
    to: `S${i + 1}`,
    departure: "10:00",
    arrival: "11:00",
    travelTime: "01:00",
    runningDays: "1111111",
    bookingUrl: null,
    depAbsMin: 600 + i * 120,
    arrAbsMin: 660 + i * 120,
    source: "live" as const,
    avlKey: `${id}-${i}`,
    availability: category
      ? {
          key: `${id}-${i}`,
          category,
          count: category === "AVAILABLE" ? 10 : null,
          rawStatus: category,
          rawNums: "",
        }
      : null,
    fare: 100,
    fromGeo: null,
    toGeo: null,
    observedAt: "2026-12-14T06:00:00Z",
  }));
  return {
    legs,
    fullyConfirmed: categories.every((c) => c === "AVAILABLE"),
    hasBlockedLeg: false,
    totalFare: 100,
    totalDurationMin: 60,
    connections: Math.max(0, legs.length - 1),
    gapsMin: [],
    modesUsed: ["train"],
    routeStops: [],
    ...options,
  };
}
test("all available legs strictly outrank cheap fast direct waitlists in every sort", () => {
  const available = journey("available", ["AVAILABLE", "AVAILABLE"], {
    totalFare: 9000,
    totalDurationMin: 1600,
    connectionSupport: "incomplete",
  });
  const waitlist = journey("waitlist", ["WAITLIST"], {
    totalFare: 10,
    totalDurationMin: 10,
    connectionSupport: "supported",
  });
  for (const sort of [
    "best",
    "cheapest",
    "fastest",
    "fewestChanges",
  ] as JourneySort[]) {
    for (const rank of [rankJourneys, rankDoorJourneys]) {
      const ranked = rank([waitlist, available], sort)!;
      assert.equal(ranked.bestOverall, available);
      assert.deepEqual(ranked.all, [available, waitlist]);
      assert.equal(ranked.cheapest, available);
      assert.equal(ranked.fastest, available);
      assert.deepEqual(ranked.confirmedOnly, [available]);
    }
  }
});
test("weakest leg controls the tier; stale legacy flags and zero seats cannot establish availability", () => {
  assert.equal(journeySeatStatus(journey("rac", ["AVAILABLE", "RAC"])), "rac");
  assert.equal(
    journeySeatStatus(journey("wl", ["AVAILABLE", "WAITLIST"])),
    "waitlist",
  );
  const unknown = journey("u", ["AVAILABLE", null], { fullyConfirmed: true });
  assert.equal(journeySeatStatus(unknown), "unknown");
  const zero = journey("z", ["AVAILABLE"]);
  zero.legs[0].availability!.count = 0;
  assert.equal(journeySeatStatus(zero), "unavailable");
  assert.equal(
    parseAvlResponse("KEY^AVAILABLE 0^").availability.get("KEY")?.category,
    "NOT_AVAILABLE",
  );
  assert.equal(journeySeatStatus({ legs: [] }), "unknown");
  assert.equal(
    applyFilters([unknown, zero], { ...DEFAULT_FILTERS, confirmedOnly: true })
      .length,
    0,
  );
});
test("RAC, waitlist, unknown and unavailable remain distinct; impossible connections stay last", () => {
  const bad = journey("bad", ["AVAILABLE"], {
    connectionSupport: "infeasible",
  });
  const candidates = [
    bad,
    journey("blocked", ["REGRET"]),
    journey("unknown", [null]),
    journey("waitlist", ["WAITLIST"]),
    journey("rac", ["RAC"]),
    journey("available", ["AVAILABLE"]),
  ];
  const ranked = rankDoorJourneys(candidates)!;
  assert.deepEqual(
    ranked.all.map((j) => j.legs[0].trainName),
    ["available", "rac", "waitlist", "unknown", "blocked", "bad"],
  );
  assert.equal(ranked.confirmedOnly.length, 1);
});
test("client cards and map preserve server order and never inject highlights from another page", () => {
  const a = journey("a", ["AVAILABLE"]),
    b = journey("b", ["AVAILABLE"], { totalDurationMin: 100 }),
    wl = journey("wl", ["WAITLIST"], { totalFare: 1 });
  const ranked = rankJourneys([wl, b, a])!;
  // Even a legacy highlight pointing at a waitlist cannot change the actual page order.
  ranked.cheapest = wl;
  ranked.fastest = wl;
  const page = { ...ranked, all: [a, b] };
  assert.deepEqual(
    buildLeadList(page).map((x) => x.journey),
    [a, b],
  );
  assert.deepEqual(
    buildMapOverview(page).map((x) => x.fullyConfirmed),
    [true, true],
  );
  const variant = structuredClone(a);
  variant.legs[0].to = "OTHER";
  assert.notEqual(journeySignature(a), journeySignature(variant));
  assert.equal(buildLeadList({ ...page, all: [a, a, variant] }).length, 2);
});
test("door shortlist exhausts the available tier before spending its budget on other seat states", () => {
  const available = Array.from({ length: 25 }, (_, i) =>
    journey(`a${i}`, ["AVAILABLE"], { totalDurationMin: 1000 + i }),
  );
  const waitlisted = Array.from({ length: 25 }, (_, i) => {
    const j = journey(`w${i}`, ["WAITLIST"]);
    j.legs[0].from = `OTHER${i}`;
    return j;
  });
  const shortlist = shortlistDoorCandidates([...waitlisted, ...available]);
  assert.equal(shortlist.length, 20);
  assert.ok(shortlist.every((j) => journeySeatStatus(j) === "available"));
});
test("seat summary and narrative distinguish unknown from available and exclude impossible connections", () => {
  const a = journey("a", ["AVAILABLE"]),
    unknown = journey("u", [null]),
    impossible = journey("bad", ["AVAILABLE"], {
      connectionSupport: "infeasible",
    });
  const summary = summarizeSeats([a, unknown, impossible]);
  assert.equal(summary.available, 1);
  assert.equal(summary.unknown, 1);
  assert.equal(summary.infeasible, 1);
  assert.equal(summary.total, 3);
  assert.equal(summary.checkedAt, "2026-12-14T06:00:00.000Z");
  assert.match(
    buildNarrative(rankJourneys([unknown]), 1, 0).headline,
    /no complete seat availability/i,
  );
});

test("seat lookup deduplicates keys, bounds batch concurrency and retains good batches after HTTP failure", async () => {
  const original = globalThis.fetch;
  let calls = 0,
    active = 0,
    peak = 0;
  globalThis.fetch = async (_url, init) => {
    calls++;
    active++;
    peak = Math.max(active, peak);
    const keys = JSON.parse(String(init?.body))
      .Data.split("~")
      .filter((s: string) => s && !s.endsWith("_f"));
    await new Promise((r) => setTimeout(r, 2));
    active--;
    if (keys.includes("B"))
      return new Response("rate limited", { status: 429 });
    return Response.json({
      data: keys.map((k: string) => `${k}^AVAILABLE 3^`).join("~"),
    });
  };
  try {
    const result = await fetchAvailability(["A", "B", "C", "A"], {
      batchSize: 1,
      concurrency: 2,
    });
    assert.equal(calls, 3);
    assert.equal(peak, 2);
    assert.deepEqual([...result.availability.keys()].sort(), ["A", "C"]);
    assert.equal(result.coverage?.complete, false);
    assert.equal(result.coverage?.failedRequests, 1);
    assert.ok(result.availability.get("A")?.observedAt);
  } finally {
    globalThis.fetch = original;
  }
});
test("a stalled availability batch cannot block completion beyond the shared deadline", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) =>
    new Promise((_, reject) => {
      const signal = init!.signal!;
      if (signal.aborted) reject(signal.reason);
      else
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
    });
  try {
    const started = Date.now();
    // Keep the event loop alive while this fixture is waiting only on an unref'ed AbortSignal timer.
    const keepAlive = setTimeout(() => {}, 1000);
    try {
      const result = await fetchAvailability(["A", "B", "C"], {
        batchSize: 1,
        concurrency: 2,
        budgetMs: 30,
      });
      assert.equal(result.availability.size, 0);
      assert.equal(result.coverage?.requests, 2);
      assert.equal(result.coverage?.complete, false);
      assert.ok(Date.now() - started < 500);
    } finally {
      clearTimeout(keepAlive);
    }
  } finally {
    globalThis.fetch = original;
  }
});
test("tomorrow and overnight split tickets use fresh per-leg dates, class and quota on every check", async () => {
  const original = globalThis.fetch,
    requests: string[] = [];
  globalThis.fetch = async (_url, init) => {
    const keys = JSON.parse(String(init?.body))
      .Data.split("~")
      .filter((s: string) => s && !s.endsWith("_f"));
    requests.push(...keys);
    return Response.json({
      data: keys
        .map(
          (k: string) =>
            `${k}^${k.includes("_SL_") ? "AVAILABLE 5" : "GNWL4/WL2"}^`,
        )
        .join("~"),
    });
  };
  try {
    const tomorrow = dateAtOffset(todayIso(), 1),
      second = dateAtOffset(tomorrow, 1);
    const candidate = journey("split", [null, null]);
    candidate.legs[0].depAbsMin = 1380;
    candidate.legs[0].arrAbsMin = 1490;
    candidate.legs[1].depAbsMin = 1530;
    candidate.legs[1].arrAbsMin = 1650;
    const a = await annotateWithAvailability(
      [candidate],
      tomorrow,
      "3A",
      "GN",
      { fareBudgetMs: 0 },
    );
    const b = await annotateWithAvailability(
      [candidate],
      tomorrow,
      "SL",
      "TQ",
      { fareBudgetMs: 0 },
    );
    assert.equal(a[0].fullyConfirmed, false);
    assert.equal(b[0].fullyConfirmed, true);
    const wireDate = (date: string) => {
      const [, month, day] = date.split("-").map(Number);
      return `${day}-${month}`;
    };
    assert.ok(requests.some((k) => k.endsWith(`_3A_GN_${wireDate(tomorrow)}`)));
    assert.ok(requests.some((k) => k.endsWith(`_SL_TQ_${wireDate(second)}`)));
    assert.equal(rankJourneys([...a, ...b])!.bestOverall, b[0]);
  } finally {
    globalThis.fetch = original;
  }
});

test("Today excludes departed services while Tomorrow stays in the correct IST day at year rollover", () => {
  const now = Date.parse("2026-12-31T18:20:00Z"); // 23:50 IST
  assert.equal(isFutureDeparture("2026-12-31", 23 * 60 + 40, now), false);
  assert.equal(isFutureDeparture("2026-12-31", 23 * 60 + 55, now), true);
  assert.equal(dateAtOffset("2026-12-31", 1), "2027-01-01");
  assert.equal(isFutureDeparture("2027-01-01", 5, now), true);
});
