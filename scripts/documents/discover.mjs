import { readFile, mkdir, writeFile } from "node:fs/promises";
import { load } from "cheerio";
const manifests = await Promise.all(
  ["data/station-rag/sources.json", "data/transit/documents.json"].map(
    async (f) => JSON.parse(await readFile(f, "utf8")),
  ),
);
const candidates = [];
for (const source of manifests
  .flatMap((m) => m.sources)
  .filter((s) => s.kind === "html")) {
  try {
    const r = await fetch(source.url, {
      headers: { "User-Agent": "Wayvaya/1.0 (+https://wayvia.xyz)" },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) continue;
    const $ = load(await r.text());
    $("a[href]").each((_, a) => {
      const href = $(a).attr("href");
      if (!href) return;
      const url = new URL(href, source.url);
      if (
        url.protocol !== "https:" ||
        url.hostname !== new URL(source.url).hostname ||
        !/\.pdf(?:\?|$)|map|accessib|transport/i.test(url.pathname)
      )
        return;
      candidates.push({
        url: url.href,
        publisher: source.publisher,
        title: $(a).text().trim(),
        discoveredFrom: source.url,
        status: "requires-entity-and-source-review",
      });
    });
  } catch {
    /* Discovery failure never replaces published evidence. */
  }
}
const seen = new Set();
const unique = candidates
  .filter((c) => {
    if (seen.has(c.url)) return false;
    seen.add(c.url);
    return true;
  })
  .slice(0, 100);
await mkdir("data/local-transit/runs", { recursive: true });
await writeFile(
  "data/local-transit/runs/document-discovery.json",
  JSON.stringify({ at: new Date().toISOString(), candidates: unique }, null, 2),
);
console.log(
  `Discovered ${unique.length} operator document/map candidates. No unreviewed navigation facts published.`,
);
