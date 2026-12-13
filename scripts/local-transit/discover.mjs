import { load } from "cheerio";
import { mkdir, writeFile } from "node:fs/promises";
const url = "https://sites.gtfs.zone/countries/in/";
const response = await fetch(url, {
  headers: { "User-Agent": "Wayvaya/1.0 (+https://wayvia.xyz)" },
  signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`Catalogue returned ${response.status}`);
const $ = load(await response.text()),
  candidates = [];
$("li").each((_, li) => {
  const text = $(li).text().replace(/\s+/g, " ").trim(),
    href = $(li).find("a").first().attr("href");
  if (href && /routes|GTFS/i.test(text))
    candidates.push({
      description: text.slice(0, 1000),
      catalogueUrl: new URL(href, url).href,
      status: "requires-review",
    });
});
await mkdir("data/local-transit/runs", { recursive: true });
await writeFile(
  "data/local-transit/runs/discovery.json",
  JSON.stringify(
    { checkedAt: new Date().toISOString(), source: url, candidates },
    null,
    2,
  ),
);
console.log(
  `Discovered ${candidates.length} candidates. No unreviewed source was activated.`,
);
