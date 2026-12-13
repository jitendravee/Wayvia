# Local station knowledge pilot

Branch: `feat/local-station-rag`. Open `/station-guide` (also in Plan & Routes).
New Delhi journey cards link here when a leg uses NDLS.

## Run

Use Node 22.18+ (or Node 24+) for native TypeScript stripping in the ingestion/test scripts.
The checked-in `index.json` works immediately with `npm run dev`. No cloud key,
database, or model download is required for **keyword retrieval and source excerpts**.

```sh
npm run dev -- --port 3015
# http://localhost:3015/station-guide
npm run rag:test
```

## Re-ingest real sources

Install Poppler (`sudo apt-get install poppler-utils` on Ubuntu), then:

```sh
npm run rag:ingest
npm run rag:ingest -- --refresh
```

The first command downloads snapshots if missing; `--refresh` fetches them again.
Snapshots stay under ignored `data/station-rag/raw/`. The six selected passages,
source URLs, download times, SHA-256 hashes, and original PDF page numbers are
stored in `index.json`. The index is replaced atomically only after every source
and section validates. Neither PDF downloads nor extraction happen during searches.

The accessibility PDF was downloaded directly from DMRC and visually checked on
pages 2 and 7. Its filename suggests 2021 but internal metadata says 2019. All
its passages are explicitly historical. The other source is the airport operator's
metro page, downloaded in December 2026; publication date is unknown. Download
recency is never represented as verification of current access or operation.
The older airport-hosted commuter guide was excluded: one hostname failed DNS and
the other returned HTML instead of a PDF.

## Enable local model retrieval and evidence selection

This workspace has a local CPU runtime and the two models downloaded under ignored
`runtime/` and `models/` directories. Start it with `npm run rag:serve`.
The checked-in index includes real 384-dimensional `all-minilm` embeddings; if no
model server is running, searches fall back visibly to keyword retrieval.
Local `.env.local` enables `qwen2.5:0.5b` evidence selection in this workspace.

On another machine, install Ollama from https://ollama.com/download, then start
`npm run rag:serve` (which uses the installed executable when no repo-local runtime exists).
Pull models that fit your machine, for example:

```sh
ollama pull all-minilm
ollama pull qwen2.5:0.5b
npm run rag:embed
```

Add to your existing `.env.local` (do not replace other configuration):

```dotenv
RAG_CHAT_MODEL=qwen2.5:0.5b
```

Restart Next. `rag:embed` stores semantic vectors using `all-minilm` (46 MB).
Optionally set `RAG_EMBED_MODEL` when running ingestion to use another installed
embedding model. Query embeddings always use the index's model. Without embeddings,
the answer model can still select evidence from keyword results.

Only `127.0.0.1:11434` is contacted. Documents and questions are not sent to a cloud
model. Retrieval first filters by selected entity, requires keyword evidence, then
adds cosine similarity when embeddings exist. The local chat model returns evidence
IDs as JSON. Only known IDs are accepted; the UI renders exact source text rather
than unconstrained generated directions. Model failure falls back visibly to source
excerpts; no result falls back to an explicit unknown response. Arbitrary generated
navigation text is deliberately not supported yet.

The workspace CPU smoke test used Ollama 0.1.48 with its extracted CPU runners;
the latest Linux bundle required additional runner libraries and was not used.
The adapter supports both modern `/api/embed` and legacy `/api/embeddings`.
The portable setup instructions above use the currently installed Ollama distribution.

## Add another document

Edit `sources.json`: add an entity, an HTTPS operator source, and selected sections.
For PDFs, specify a physical page (1-based), exact `start` text and exclusive `end`
text as extracted by `pdftotext -layout file.pdf -`. Empty `end` means end of page.
For HTML, markers apply after scripts/navigation are removed and block elements
are separated by newlines. Each section must be associated with explicit entity IDs.
Add extra sections for long documents rather than indexing entire mixed-station tables.

Run ingestion and inspect the resulting passages. Review the PDF visually, especially
merged table rows: in this source, station names can sit in the middle of a multi-line
row, so extraction boundaries deliberately include the complete relevant row. Changed
markers stop ingestion and preserve the previous index. Scanned diagrams require OCR
and review before adding them; this pilot does not infer topology from drawings.

## API

- `GET /api/station-guide`: coverage, source provenance, index and model configuration.
- `POST /api/station-guide`: `{ "entityId": "new-delhi", "question": "Which entrances and lifts are documented?" }`.
- Response includes `status`, retrieval/model mode, evidence, page links, and caveats.
- Operational questions (platforms, departures, current gate/lift operation) return
  `live_required` with no document-based operational claim.
- The separate train panel requests existing `/api/erail/runningStatus` on demand.
  It labels source update time separately from local fetch time and does not use
  potentially stale platform data for directions. An upstream outage is shown as
  unavailable, never replaced with generated train information.

## Scope and next step

This is a local, source-backed access-information pilot, not full door-to-door routing.
It does not have live metro/bus feeds, a street routing provider, validated indoor
path graphs, automatic polling/replanning, PDF uploads, or booking. The selected
entity and question are not persisted. API body limits and local model timeouts are
enforced. No change to existing city-to-city discovery or ranking is required.

Before widening coverage, obtain current station documents and authorized operator
feeds, add verified entrance coordinates/path edges, and feed their traversal times
into connection validation. Keep those structured paths and live observations separate
from the RAG index. Flights and estimated gap transfers in the existing planner are
unchanged by this pilot.
