# Local station knowledge pilot

Branch: `feat/local-station-rag`. Access notes now appear automatically **inside journey planner result cards**; `/station-guide` redirects to the planner. See [door-to-door setup](../local-transit/README.md) for exact-place inputs, local routes, transfer checks and current coverage. The ingestion and model commands below still apply to the document index.

## Run

Use Node 22.18+ (or Node 24+) for native TypeScript stripping in the ingestion/test scripts.
The checked-in `index.json` works immediately with `npm run dev`. No cloud key,
database, or model download is required for **keyword retrieval and source excerpts**.

```sh
npm run dev -- --port 3015
# http://localhost:3015/journey-planner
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

## Knowledge module scope

This module supplies document evidence inside journey cards through the door-to-door
service. That service now adds street routes, local Delhi bus schedules and connection
checks; see the linked setup guide above. Per-card access notes use exact-entity keyword
retrieval over the indexed evidence, avoiding a separate model call per station on every
search. The legacy question API can still use Ollama embeddings and evidence selection.
Neither module infers operational platforms, current lift status or indoor path graphs.
Live bus/metro feeds, automatic disruption replanning, PDF uploads and booking remain
outside this implementation. The existing city-to-city ranking is unchanged.

Before widening coverage, obtain current station documents and authorized operator
feeds, add verified entrance coordinates/path edges, and feed their traversal times
into connection validation. Keep those structured paths and live observations separate
from the RAG index. Flights and estimated gap transfers in the existing planner are
unchanged by this pilot.
