# Bus and mixed journey discovery

The previous pipeline silently removed buses unless a verification flag was set, while its GetBusList request and response assumed an older shape. That prevented the main journey planner from producing intercity bus and train/bus combinations.

## Current public website adapter

On 2026-12-16 the anonymous [Ixigo Mumbai–Ahmedabad page](https://www.ixigo.com/buses/mumbai-ahmedabad-sts) and its public client assets were inspected. The current client uses:

- `GET /wap/abus-autocompleter/api/v1/results?s=...` for dynamic city IDs.
- `POST /buslist/v3/services` with source/destination names and IDs, ISO `jdate`, `prd=mobile`, `filters=1`, `isReturnJourney=0`, `version=105`, `seo=0`, `meta=0`.
- A successful response with matching `sourceId`, `destinationId`, `journeyDate` and `services[]`. Each service has nested `timings`, `fares` and `seatStats`.

The sampled 2026-12-22 response contained 255 services. Its arrival epochs were consistently 330 minutes later than the displayed arrival clocks. The mapper uses the dated IST departure plus the reported duration, and accepts that result only when it agrees with the displayed arrival clock. It rejects other departure dates and conflicting times. Missing seat counts remain unknown; one remaining bus seat counts as available, rather than railway RAC. Booking links retain the actual service date.

This is a public website connector, not an official operator API. Requests use an identifying User-Agent, no login credentials or challenge bypass, at most two concurrent calls, bounded queue waits and access/rate-limit cooldowns. A 403 or 429 stops further requests during cooldown; provider failures remain distinct from successful empty searches. No search-engine snippets or undated SEO inventory are used as live seats.

Buses are enabled by default. `BUS_SEARCH_ENABLED=0` disables them explicitly. Dated bus availability is queried anew for each search instead of replaying the old 20-minute combined candidate cache. Simultaneous identical requests coalesce; reference city IDs have a bounded cache.

## Mixed routing

The place graph checks direct buses, then mode pairs through up to three geographically ranked hubs, followed by mode triples. This includes bus→train, train→bus, bus→bus and train→bus→train. Each onward request uses the actual feasible boarding date, including after midnight. Mode sequences retain independent candidate groups so an earlier train-only arrival cannot prune every bus prefix. Transfer buffers, maximum waits and full elapsed journey duration apply during expansion.

Each search has at most 18 bus-edge requests and 56 generic edges, plus separate combination caps. Reaching a cap is disclosed. This is bounded discovery, not a claim to enumerate every possible route. Available seats on all intercity legs still rank first. Bus stop names are service-specific provider options; they do not establish exact boarding coordinates or individual stop times. A bus/train transfer remains locally incomplete until its actual boarding/alighting points can be checked.

## Deployment and presentation

`data:sync` publishes feed calendars/exceptions alongside the existing normalized stops and patterns. A host without the local GTFS files can reconstruct all four published regional feeds from Neon using a consistent read-only snapshot, with a five-minute per-process cache. Local file feeds retain priority where present. Regional schedule routing works without MOTIS, with estimated walking access clearly labelled. MOTIS street geometry remains a separate service.

The planner exposes All transport, Train, Bus and Train + bus above the cards. Switching from train-only results to All transport or Train + bus requests both providers instead of preserving the earlier train-only mode list. Compact cards show bus operator names and actual selected local transit lines. The timeline includes service-specific boarding/drop-off options. Maps require actual bus points and do not substitute railway-station pins for city-only bus services.

Regression tests cover the captured response, midnight connections, date/route mismatches, seat counts, elapsed-duration limits, train→bus→train discovery, filter switching and PostgreSQL-only schedule routing.
