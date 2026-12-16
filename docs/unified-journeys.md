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

No unrestricted, verified free nationwide live platform feed was found. The eRail running-status page's service-date parameter remains unverified, so those observations never assign a platform or move a passenger's dated itinerary. Manual updates work immediately. Flights require a real provider. Dated Ixigo v3 intercity bus discovery is enabled by default; see [the multimodal adapter notes](multimodal-buses.md). `BUS_SEARCH_ENABLED=0` explicitly disables bus searches. The old `IXIGO_CONTRACT_VERIFIED` flag is no longer required.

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

## Availability-first discovery and ranking

The default product priority is a usable journey with seats on every intercity leg. The engine queries date-, class- and quota-specific availability for every unique leg in its generated candidate set, including each ticket in a same-train split. The second ticket's boarding day can differ from the search date. Timetable candidates can be cached; seat observations are fetched again on each search or explicit refresh.

Ranking uses strict groups: all legs available, RAC, waitlisted, incomplete/unknown, then unavailable. A single unknown, waitlisted or blocked leg prevents the whole journey from entering the all-available group. Zero reported seats never counts as available. Physically infeasible connections are always last and cannot pass the available-only filter. Within a seat group, local connection quality and the selected price, duration or physical-change preference determine the order. Same-train splits count as multiple tickets but zero physical train changes.

Local-route evaluation spends its bounded shortlist on available-seat candidates before lower seat groups. The UI preserves the backend's order and pagination; cheapest/fastest highlights do not insert waitlisted cards above available journeys. Map ranks match the leading cards. Partial matches appear after complete journeys. The planner includes Today/Tomorrow shortcuts, per-leg seat status, group counts, observation time and an explicit refresh action. Failed refreshes retain the prior results with an error rather than presenting them as newly checked.

Availability requests deduplicate keys and use batches of at most 200, at most three simultaneous requests, at most 40 requests, and a shared 15-second deadline. Successful batches survive another batch's failure; unreturned legs remain unknown. Provider errors and missing observations never become available seats. Requests do not bypass provider rate limits.

This is bounded combination search, not proof of every possible itinerary in India. Junction breadth, connection depth, split-point selection, provider coverage and time budgets limit discovery. A “Search more connections” action is available when the current results have no all-available option and another depth is allowed. Availability on a later date is not substituted for the chosen departure date, and “available” is a provider observation rather than an issued ticket.

## Dense-corridor search limits and worker isolation

Rail connection expansion uses bounded round-robin lanes across hub chains and initial services, with a coprime traversal to spread downstream service choices. It checks calendars and transfer times during expansion and yields to the event loop every 512 attempts. A connecting tier retains at most 6,000 ordinary or dynamic one-change candidates, 8,000 two-change candidates, and 2,000 three-change candidates, with at most 150,000 attempts per expansion. Direct services and special ticket splits are outside these connection caps. `graph.searchLimits` reports attempts, retained candidates and whether exploration was limited; the planner displays that limitation. These limits prevent dense corridors such as Mumbai–Ahmedabad from allocating millions of complete journey objects before seat checking. Available-seat ranking still applies to the retained candidates; the engine does not claim exhaustive discovery.

Each BullMQ search runs in an isolated Node process with a 768 MB heap limit and a 70-second external deadline. Queue lock renewal and scheduled jobs stay in the parent worker. A crash or forced timeout marks only that owner's unfinished search failed, while completed searches stay intact. The regular search deadline remains 60 seconds.

Progress streams rotate after 25 seconds with a reconnect event, rather than declaring the durable search failed. The client polls the same search ID for completion and forwards its latest saved progress; it does not launch another provider fan-out. Actual failed search records remain terminal errors.

Provider metropolitan responses are additionally checked against the selected city's known physical terminals. A rail service terminating at Vadodara cannot stand in for a Mumbai–Ahmedabad rail journey. Extended tickets use their actual alighting station for this check. The mistaken Ahmedabad mapping of CYI was removed: [the provider identifies CYI as Chhayapuri (Vadodara), distinct from CLDY/Chandlodiya](https://test2.erail.in/trains-between-stations/CYI/CLDY).
