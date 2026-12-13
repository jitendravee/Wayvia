# Unified journeys

Wayvaya searches intercity services, evaluates local access and transfers before ranking, and renders one expandable timeline in the journey planner. `/station-guide` stays redirected to the planner.

## Run locally

The current workspace has local services and imported datasets. Start the web app with `npm run dev`; run durable jobs with `npm run workers` if a worker is not already running.

For a fresh Ubuntu/Debian workstation without Docker:

```sh
npm install
npm run local:setup
npm run platform:migrate
npm run transit:ingest
npm run documents:ingest
npm run data:sync
npm run routing:start
npm run notifications:setup
npm run workers
```

Run `npm run dev` in another terminal. `local:setup` downloads distribution packages and extracts them under ignored `data/infrastructure`; it does not require root or alter system services. Its PostgreSQL trust authentication is for a loopback-only development instance. Use authenticated infrastructure for deployment.

Docker alternative: `docker compose up -d --build`, configure `.env.local` using `.env.example`, and run the migration/import commands above. The database image includes PostGIS and pgvector. MOTIS uses its native bootstrap independently of Docker. `npm run local:start` restarts the extracted database/Redis services; `npm run routing:start` starts regional routers. Worker logs live under `data/infrastructure` when started by the local helper.

For vector retrieval, install/start Ollama, pull `all-minilm`, configure `RAG_EMBED_MODEL=all-minilm`, run `npm run documents:ingest -- --embed`, then `npm run data:sync`. A small local chat model may select evidence IDs through the existing guide API; route search does not call a language model for every stop. Lexical retrieval and exact source excerpts remain available if the model fails.

## Sources and runners

`data/transit/sources.json` registers regional GTFS publishers, licences, URLs, provenance and timing accuracy. Enabled sources cover Delhi buses, Mumbai-region buses, Pune buses and an unofficial Bengaluru Metro timetable. Bengaluru intermediate times remain labelled approximate. The expired Delhi Metro catalogue feed is disabled.

Sources checked during implementation:

- [Delhi Transport Stack](https://delhi.transportstack.in/data-services).
- [Mumbai community feed and MIT-0 licence](https://github.com/croyla/mumbai-gtfs).
- [Pune community feed and MIT-0 licence](https://github.com/croyla/pmpml-gtfs).
- [Unofficial Bengaluru Metro feed and timing caveat](https://github.com/Vonter/bmrcl-gtfs).
- [Indian feed discovery catalogue](https://sites.gtfs.zone/countries/in/).
- [MOTIS](https://github.com/motis-project/motis), [BBBike city extracts](https://download.bbbike.org/osm/bbbike/) and [OpenStreetMap attribution](https://www.openstreetmap.org/copyright).

The importer validates ZIP size, required tables, references, coordinates, time ordering and service validity. It preserves service days beyond midnight, calendars, exceptions, pickup restrictions, transfers and accessibility flags. Invalid imports are quarantined; the previous published version stays available. Raw snapshots and compiled versions stay outside Git. Imports are process-locked and published atomically.

`data/transit/documents.json` augments the existing reviewed DMRC/Delhi Airport sources with operator guidance for Mumbai Airport. Downloaded documents are hashed, entity-scoped and extracted using reviewed boundaries. A changed section or scanned PDF requiring OCR is quarantined instead of producing unreviewed directions. Historical material remains historical. Discovery produces candidates for review, not automatically trusted navigation claims.

Useful commands:

| Command                               | Purpose                                                             |
| ------------------------------------- | ------------------------------------------------------------------- |
| `npm run transit:ingest`              | Refresh enabled regional schedules                                  |
| `npm run data:discover`               | Find additional Indian GTFS candidates                              |
| `node scripts/documents/discover.mjs` | Discover operator map/PDF candidates                                |
| `npm run documents:ingest`            | Refresh reviewed document excerpts                                  |
| `npm run data:sync`                   | Transactionally import stops, patterns and evidence into PostgreSQL |
| `npm run routing:start`               | Prepare validated regional MOTIS datasets and start routers         |
| `npm run providers:check`             | Sample-check the rail parser and report provider capabilities       |
| `npm run trips:poll`                  | Run selected-trip monitoring once                                   |

BullMQ schedules transit/document refresh daily, discovery weekly, provider checks daily, selected-trip polling every minute and expired-record cleanup daily. Workers use source-specific timeouts and retain failed-job histories. `AUTO_REFRESH_ROUTING=1` refreshes routing after schedule ingestion. Regional routing versions are built separately and activated after health checks. Public Transitous infrastructure is not used for production fan-out; its [usage policy](https://transitous.org/api/) restricts commercial use. Public Photon is a limited prototype fallback; configure a regional instance for deployment.

## Search and persistence

The runtime is Next.js plus Node workers, PostgreSQL/PostGIS/pgvector, Redis/BullMQ with compressed shared candidate caching, versioned local object files and regional MOTIS instances. File storage remains a single-process development fallback when `DATABASE_URL` is absent. Use PostgreSQL for multiple processes or deployments; do not use local file fallback across replicas.

`POST /api/v1/journey-searches` accepts city/station queries, date, modes, filters, and private `door` preferences: exact origin/destination, boarding allowance, earliest departure, walking limit and wheelchair requirements. It returns a search ID and event URL. Search requests use POST; private coordinates are excluded from shared links.

`GET /api/v1/journey-searches/:id/events` streams real stages and a terminal result/error. `GET /api/v1/journey-searches/:id` supports reconnecting to the same durable job. Guest sessions use HttpOnly cookies and owner-scoped records. Searches expire after 24 hours and trips after 30 days. Cross-origin mutations are rejected. A passenger can run at most two concurrent searches. No PNR, payment card or passenger identity is required.

The bounded search considers alternate reachable terminals, up to three intercity legs by default, source calendars and overnight boarding dates. eRail service masks are normalized Monday-first; shifted boarding-day masks and physical station codes are verified against captured provider data. Metropolitan queries never replace a train’s actual stops with the queried city’s station code. It evaluates up to twenty diverse shortlisted journeys for local access within a separate budget; unchecked candidates stay explicitly incomplete. Supported/estimated/incomplete/infeasible grades remain distinct from ticket availability. Prices from undocumented batch fare fields are labelled estimates. Missing prices never become zero. Availability requests are conservatively limited to the next 30 days because the third-party wire key omits the year; schedules outside that application window keep unknown availability. The current rail provider's origin-extension booking-date ambiguity excludes those candidates from recommendations; ordinary routes and dated same-train splits remain supported.

Legacy search APIs share the same underlying search engine. UI refetches use the private versioned API. Mock flights and synthetic gap buses cannot become validated passenger connections. An individual timetable or availability failure preserves other results and produces an incomplete-provider warning.

## Trips, live observations and recovery

`POST /api/v1/trips` selects a journey by search ID and journey ID. Selection and external booking-link clicks do not confirm tickets. Confirmations are explicitly passenger-reported. Trip actions include boarding, alighting, completing, reporting a missed service/delay, setting a current position, requesting alternatives and accepting a proposal. Version checks reject conflicting writes. Boarding progress is retained independently from disruption state.

Replanning changes the remaining journey, preserves completed history and the next usable booked service, and creates a proposal. Acceptance creates an immutable itinerary revision. New purchases are identified. No worker automatically purchases, cancels or refunds tickets. The booking gateway contract is isolated for future in-app integrations.

No unrestricted, verified free nationwide live platform feed was found. The eRail running-status page's service-date parameter remains unverified, so those observations never assign a platform or move a passenger's dated itinerary. Manual updates work immediately. Flights require a real provider; the Ixigo website returned a rate-limit page during validation, so intercity bus discovery remains gated by `IXIGO_CONTRACT_VERIFIED`.

A permitted rail operational adapter can be connected with `RAIL_STATUS_PROVIDER_URL` and optional bearer key. Wayvaya requests `serviceId`, `serviceDate` (boarding date), and `stopCode`. The JSON response contract is:

```json
{
  "serviceId": "12345",
  "serviceDate": "2026-12-21",
  "stopCode": "KOTA",
  "observedAt": "2026-12-21T12:00:00Z",
  "status": "delayed",
  "predictedArrival": "2026-12-21T12:15:00Z",
  "platform": "2"
}
```

This is an adapter contract, not a bundled live dataset. Updates must match the dated service and stop and be no more than five minutes old. Valid cancellations or predicted missed connections trigger alerts; automatic proposals require confirmed progress/position. Replanning still requires passenger acceptance. Shared observations are separated by service date and stop; connection-risk decisions are passenger-specific.

Register permitted local GTFS-Realtime feeds in `data/transit/realtime.json`, mapped to their exact schedule source. MOTIS handles those updates; no RT source is enabled by default. Keep credentials in server environment variables referenced by `headerEnv`.

Web push requires `npm run notifications:setup` and a passenger opt-in. Private API responses are never cached by the service worker. Passengers can download a saved itinerary for offline reference. Continuous background location is not assumed.

## UI and verification

The planner uses an original design informed by [Rome2Rio's address-to-address discovery](https://www.rome2rio.com/), [Omio's comparison flow](https://www.omio.com/how-it-works), and [Citymapper's next-step guidance](https://content.citymapper.com/news/597/go-your-personal-trip-assistant).

Each card contains one timeline: first mile, services, physical transfers and last mile. Evidence appears next to the relevant stop. Local maps use actual MOTIS geometry when available; fallback access estimates are labelled. Desktop results synchronize with the overview map, and mobile provides list/map controls. Coverage, uncertainty, booking links and current-trip actions remain inside the planner.

Run `npm run rag:test`, `npm run platform:test`, `npm run transit:test`, `npx tsc --noEmit`, and `npm run build -- --webpack`. Tests cover temporal rollover, operating-day exceptions, transfer feasibility, accessibility uncertainty, evidence abstention, bounded large searches, provider freshness, private ownership, ticket confirmation and conflicting itinerary updates. Real-data browser checks should additionally verify desktop/mobile overflow, searching with exact coordinates, saving a selected journey and viewing its next step.
