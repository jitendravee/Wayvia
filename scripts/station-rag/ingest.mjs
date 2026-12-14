import { readFile, writeFile, mkdir, stat, rename } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { load } from "cheerio";
import { embed } from "../../lib/station-rag/ollama.ts";

const root = path.resolve("data/station-rag");
const manifest = JSON.parse(await readFile(path.join(root, "sources.json"), "utf8"));
await mkdir(path.join(root, "raw"), { recursive: true });
const useEmbeddings = process.argv.includes("--embed");
const model = process.env.RAG_EMBED_MODEL || "all-minilm";
const index = { version: 1, builtAt: new Date().toISOString(), entities: manifest.entities, sources: [], chunks: [], ...(useEmbeddings ? { embeddingModel: model } : {}) };

for (const source of manifest.sources) {
  if (path.basename(source.file) !== source.file || !/^https:\/\//.test(source.url)) throw new Error(`Invalid manifest source: ${source.id}`);
  const target = path.join(root, "raw", source.file);
  let raw;
  try { raw = await readFile(target); } catch { /* Download missing snapshots below. */ }
  if (!raw || process.argv.includes("--refresh")) {
    const response = await fetch(source.url, { signal: AbortSignal.timeout(45_000) });
    if (!response.ok) throw new Error(`${source.id}: HTTP ${response.status}`);
    const length = Number(response.headers.get("content-length") || 0);
    if (length > 20_000_000) throw new Error("Source too large");
    const reader = response.body.getReader();
    const buffers = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 20_000_000) { await reader.cancel(); throw new Error("Source too large"); }
      buffers.push(Buffer.from(value));
    }
    raw = Buffer.concat(buffers);
    if (source.kind === "pdf" && raw.subarray(0, 5).toString() !== "%PDF-") throw new Error(`${source.id}: server returned a non-PDF; previous index retained`);
    await writeFile(target, raw);
  }
  let pages;
  if (source.kind === "pdf") {
    if (raw.subarray(0, 5).toString() !== "%PDF-") throw new Error(`${source.id}: invalid PDF snapshot`);
    // No shell interpolation. Poppler must be installed; scanned PDFs need OCR before ingestion.
    pages = execFileSync("pdftotext", ["-layout", target, "-"], { maxBuffer: 20_000_000 }).toString().split("\f");
  } else {
    const $ = load(raw.toString());
    $("script,style,nav,header,footer").remove();
    $("p,h1,h2,h3,h4,tr,li").append("\n");
    pages = [$("body").text().replace(/[^\S\n]+/g, " ").replace(/\n+/g, "\n")];
  }
  const retrievedAt = (await stat(target)).mtime.toISOString();
  index.sources.push({ ...source, sha256: createHash("sha256").update(raw).digest("hex"), retrievedAt });
  for (const [sectionNumber, section] of source.sections.entries()) {
    if (!section.entityIds.length || section.entityIds.some((id) => !manifest.entities.some((entity) => entity.id === id))) throw new Error("Unknown or missing entity");
    const page = pages[(section.page || 1) - 1];
    if (!page) throw new Error(`${source.id}: missing page ${section.page}`);
    const start = page.indexOf(section.start);
    const end = section.end ? page.indexOf(section.end, start + section.start.length) : page.length;
    if (start < 0 || end <= start) throw new Error(`${source.id}: section ${sectionNumber} boundaries changed; review document before reindexing`);
    const text = page.slice(start, end).replace(/[ \t]+/g, " ").trim();
    if (text.length < 30 || text.length > 6000) throw new Error(`${source.id}: unexpected section size; review extraction`);
    index.chunks.push({ id: `${source.id}-${sectionNumber + 1}`, sourceId: source.id, entityIds: section.entityIds, ...(section.page ? { page: section.page } : {}), text });
  }
}
if (useEmbeddings) {
  const vectors = await embed(index.chunks.map((chunk) => chunk.text), model);
  index.chunks.forEach((chunk, i) => { chunk.embedding = vectors[i]; });
}
await writeFile(path.join(root, "index.json.tmp"), JSON.stringify(index, null, 2) + "\n");
await rename(path.join(root, "index.json.tmp"), path.join(root, "index.json"));
console.log(`Indexed ${index.chunks.length} passages from ${index.sources.length} sources. Retrieval: ${useEmbeddings ? model + " + keyword" : "keyword"}.`);
