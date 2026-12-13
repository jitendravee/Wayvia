import nextEnv from "@next/env";
import { readFile, writeFile, mkdir, rename, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { load } from "cheerio";
import { embed } from "../../lib/station-rag/ollama";
nextEnv.loadEnvConfig(process.cwd());
type Section = {
  entityIds: string[];
  page?: number;
  start: string;
  end?: string;
};
type Source = {
  id: string;
  url: string;
  kind: string;
  file: string;
  sections: Section[];
  [key: string]: unknown;
};
const root = path.resolve("data/station-rag"),
  rawRoot = path.resolve("data/documents/raw");
await mkdir(rawRoot, { recursive: true });
const original = JSON.parse(
    await readFile(path.join(root, "sources.json"), "utf8"),
  ),
  extra = JSON.parse(await readFile("data/transit/documents.json", "utf8"));
let previous;
try {
  previous = JSON.parse(await readFile(path.join(root, "index.json"), "utf8"));
} catch {
  previous = { sources: [], chunks: [] };
}
const index = {
  version: 1,
  builtAt: new Date().toISOString(),
  entities: [...original.entities, ...extra.entities],
  sources: [] as unknown[],
  chunks: [] as {
    id: string;
    sourceId: string;
    entityIds: string[];
    page?: number;
    text: string;
    embedding?: number[];
  }[],
};
const reports = [];
for (const source of [...original.sources, ...extra.sources] as Source[]) {
  try {
    if (
      path.basename(source.file) !== source.file ||
      !source.url.startsWith("https://")
    )
      throw new Error("Invalid reviewed source");
    const target = path.join(rawRoot, source.file),
      metaFile = target + ".metadata.json";
    let meta: { etag?: string; lastModified?: string; retrievedAt?: string } =
      {};
    try {
      meta = JSON.parse(await readFile(metaFile, "utf8"));
    } catch {}
    let raw: Buffer | undefined;
    try {
      raw = await readFile(target);
    } catch {
      try {
        raw = await readFile(path.join(root, "raw", source.file));
      } catch {}
    }
    const headers: Record<string, string> = {
      "User-Agent": "Wayvaya/1.0 (+https://wayvia.xyz)",
    };
    if (meta.etag) headers["If-None-Match"] = meta.etag;
    if (meta.lastModified) headers["If-Modified-Since"] = meta.lastModified;
    const response = await fetch(source.url, {
      headers,
      signal: AbortSignal.timeout(30000),
      redirect: "error",
    }).catch(() => null);
    if (response?.ok) {
      if (Number(response.headers.get("content-length") || 0) > 20000000)
        throw new Error("Document too large");
      const reader = response.body!.getReader(),
        parts: Buffer[] = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 20000000) {
          await reader.cancel();
          throw new Error("Document too large");
        }
        parts.push(Buffer.from(value));
      }
      raw = Buffer.concat(parts);
      if (source.kind === "pdf" && raw.subarray(0, 5).toString() !== "%PDF-")
        throw new Error("Source returned a non-PDF");
      await writeFile(target + ".tmp", raw);
      await rename(target + ".tmp", target);
      meta = {
        etag: response.headers.get("etag") || undefined,
        lastModified: response.headers.get("last-modified") || undefined,
        retrievedAt: new Date().toISOString(),
      };
      await writeFile(metaFile, JSON.stringify(meta));
    } else if (response?.status !== 304 && !raw)
      throw new Error(`Download failed (${response?.status || "network"})`);
    if (!raw) throw new Error("No document snapshot");
    let pages: string[];
    if (source.kind === "pdf") {
      if (raw.subarray(0, 5).toString() !== "%PDF-")
        throw new Error("Invalid PDF snapshot");
      await writeFile(target, raw);
      pages = execFileSync("pdftotext", ["-layout", target, "-"], {
        maxBuffer: 20000000,
        timeout: 30000,
      })
        .toString()
        .split("\f");
      if (pages.join("").trim().length < 50)
        throw new Error(
          "Scanned PDF requires OCR and extraction review before publication",
        );
    } else {
      const $ = load(raw.toString());
      $("script,style,nav,header,footer,form").remove();
      $("p,h1,h2,h3,h4,tr,li").append("\n");
      pages = [
        $("body")
          .text()
          .replace(/[^\S\n]+/g, " ")
          .replace(/\n+/g, "\n"),
      ];
    }
    const chunks = [];
    for (const [n, section] of source.sections.entries()) {
      if (
        section.entityIds.some((id) => !index.entities.some((e) => e.id === id))
      )
        throw new Error("Unknown entity mapping");
      const page = pages[(section.page || 1) - 1];
      if (!page) throw new Error("Missing reviewed page");
      const start = page.indexOf(section.start),
        end = section.end
          ? page.indexOf(section.end, start + section.start.length)
          : page.length;
      if (start < 0 || end <= start)
        throw new Error(`Section ${n + 1} changed; extraction requires review`);
      const text = page
        .slice(start, end)
        .replace(/[ \t]+/g, " ")
        .trim();
      if (text.length < 30 || text.length > 6000)
        throw new Error("Section size changed; extraction requires review");
      chunks.push({
        id: `${source.id}-${n + 1}`,
        sourceId: source.id,
        entityIds: section.entityIds,
        ...(section.page ? { page: section.page } : {}),
        text,
      });
    }
    index.sources.push({
      ...source,
      sha256: createHash("sha256").update(raw).digest("hex"),
      retrievedAt: meta.retrievedAt || (await stat(target)).mtime.toISOString(),
    });
    index.chunks.push(...chunks);
    reports.push({
      id: source.id,
      status:
        response?.ok || response?.status === 304 ? "ready" : "snapshot-only",
      chunks: chunks.length,
    });
  } catch (error) {
    index.sources.push(
      ...previous.sources.filter((s: { id: string }) => s.id === source.id),
    );
    index.chunks.push(
      ...previous.chunks.filter(
        (c: { sourceId: string }) => c.sourceId === source.id,
      ),
    );
    reports.push({
      id: source.id,
      status: "quarantined",
      error: error instanceof Error ? error.message : "Extraction failed",
    });
  }
}
if (process.argv.includes("--embed")) {
  const model = process.env.RAG_EMBED_MODEL || "all-minilm";
  const vectors = await embed(
    index.chunks.map((c) => c.text),
    model,
  );
  index.chunks.forEach((c, i) => (c.embedding = vectors[i]));
  Object.assign(index, { embeddingModel: model });
}
await writeFile(
  path.join(root, "index.json.tmp"),
  JSON.stringify(index, null, 2) + "\n",
);
await rename(path.join(root, "index.json.tmp"), path.join(root, "index.json"));
await mkdir("data/local-transit/runs", { recursive: true });
await writeFile(
  "data/local-transit/runs/documents.json",
  JSON.stringify({ at: new Date().toISOString(), sources: reports }, null, 2),
);
console.log(JSON.stringify({ chunks: index.chunks.length, reports }));
if (reports.some((r) => r.status === "quarantined")) process.exitCode = 1;
