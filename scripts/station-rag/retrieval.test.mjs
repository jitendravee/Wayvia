import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { retrieve, needsLiveData, cosine } from "../../lib/station-rag/retrieval.ts";
import { selectEvidence, embed } from "../../lib/station-rag/ollama.ts";

const index = JSON.parse(await readFile(new URL("../../data/station-rag/index.json", import.meta.url), "utf8"));

test("New Delhi lift guidance cites the actual DMRC pages and excludes airport lifts", () => {
  const result = retrieve(index, "new-delhi", "Which entrances and lifts are documented?");
  assert.ok(result.length > 0);
  assert.ok(result.every((chunk) => chunk.entityIds.includes("new-delhi")));
  assert.ok(result.some((chunk) => chunk.page === 7 && chunk.text.includes("Ajmeri Gate")));
  assert.ok(!result.some((chunk) => chunk.text.includes("Mehram Nagar")));
});

test("airport connections retrieve a real operator passage", () => {
  const result = retrieve(index, "delhi-airport", "How do I reach Terminal 1 by Magenta Line?");
  assert.ok(result.some((chunk) => chunk.sourceId === "dial-metro" && chunk.text.includes("Magenta")));
});

test("unknown station and unsupported facts abstain, even with a semantic vector", () => {
  assert.deepEqual(retrieve(index, "mumbai", "lifts"), []);
  assert.deepEqual(retrieve(index, "new-delhi", "sushi restaurant luggage locker", [1, 0]), []);
  assert.deepEqual(retrieve(index, "new-delhi", "How do I get to the station?"), []);
});

test("operational questions require live data rather than PDF guidance", () => {
  for (const question of ["Which platform today?", "Next metro?", "Is the lift working?", "When does the train leave?", "Is Gate 6 open?", "Train delayed", "Metro departure times", "Are lifts available now?"]) assert.equal(needsLiveData(question), true, question);
  assert.equal(needsLiveData("Which entrances and lifts are documented?"), false);
});

test("source evidence has hashes, page citations, and explicit historical caveats", () => {
  for (const source of index.sources) assert.match(source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(index.sources.find((s) => s.id === "dmrc-accessibility").historical, true);
  for (const chunk of index.chunks.filter((c) => c.sourceId === "dmrc-accessibility")) assert.ok(chunk.page >= 1 && chunk.page <= 7);
  assert.ok(!index.chunks.find((c) => c.id === "dmrc-accessibility-2").text.includes("Shivaji"));
});

test("cosine rejects incompatible vectors", () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([0, 0], [1, 0]), 0);
  assert.equal(cosine([1], [1, 0]), 0);
});

test("local model accepts only supplied evidence IDs and valid embeddings", async () => {
  const originalFetch = globalThis.fetch;
  const originalModel = process.env.RAG_CHAT_MODEL;
  process.env.RAG_CHAT_MODEL = "test-model";
  try {
    globalThis.fetch = async () => Response.json({ message: { content: '{"ids":["made-up"]}' } });
    await assert.rejects(selectEvidence("lift", [{ id: "real", text: "Lift No.2" }]));
    globalThis.fetch = async () => Response.json({ message: { content: '{"ids":["1"]}' } });
    assert.deepEqual(await selectEvidence("lift", [{ id: "real", text: "Lift No.2" }]), ["real"]);
    globalThis.fetch = async () => Response.json({ embeddings: [[1, 0]] });
    assert.deepEqual(await embed("lift", "test-model"), [[1, 0]]);
    await assert.rejects(embed(["lift", "gate"], "test-model"));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalModel === undefined) delete process.env.RAG_CHAT_MODEL; else process.env.RAG_CHAT_MODEL = originalModel;
  }
});
