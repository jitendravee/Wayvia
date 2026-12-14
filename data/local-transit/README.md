# Door-to-door planning in journey results

The planner now renders **Leave your door → intercity services → local transfers → final address** inside each journey card. It automatically retrieves access notes for the actual stops in the itinerary. There is no separate guide workflow; `/station-guide` redirects to `/journey-planner`.

## Local setup, no paid key

```sh
npm run transit:ingest
npm run dev -- --webpack --port 3016
```

In the planner, keep the existing city/station and date search. Select the precise start and final places in the additional location inputs. Use **Find** and choose a result, enter `latitude,longitude`, or use the current-location button. These locations remain in browser memory and POST bodies, outside shared URLs and ticket-sharing links. Updating a selected location refreshes the local sections without rerunning intercity discovery.

The ingestion command downloads Delhi Transport Stack's public Delhi bus GTFS (30 MB compressed) and compiles 6,862 stops, 3,498 patterns and 80,357 trips from the downloaded snapshot. Counts can change on refresh. No timetable is embedded in application code. Raw and compiled data remain ignored by Git; a fresh checkout needs `transit:ingest`. Delete the ZIP under `raw/` to download a new snapshot, then rerun the command. The compiled file is replaced atomically and picked up by its modified time.

Source: https://dts-backend.transportstack.in/api/dataset/otd/download-file?agency=delhi-buses&category=static_gtfs&filename=delhi_buses_static_gtfs_v1.zip

Publisher terms: https://dts-backend.transportstack.in/api/document/download/5/02fde801-a396-4463-a7ba-3dab62638f68

The local router checks service calendars and exceptions, including previous service-day trips with `25:xx` times. It searches direct buses with nearby boarding/alighting stops. Its short walking approaches are explicitly **distance estimates**, not verified footpaths. This is not a general multi-bus graph solver. Published stop times are not live predictions. Raw/derived feed data are not redistributed in the repository.

## Free online providers

- Photon provides user-initiated place lookup: https://photon.komoot.io/
- Transitous/MOTIS provides dated transit, walking and road routes: https://transitous.org/api/
- Visible source attribution includes https://transitous.org/sources/ and the GTFS publisher.

Online requests are serialized, spaced at least 1.1 seconds apart and capped at 200 per UTC day per server process. The UI requests only cards that enter the viewport, caches results briefly in memory and does not poll or prefetch every result. Each upstream call times out after 15 seconds. An outage never becomes a fabricated route. Car options are road/taxi estimates, not confirmed auto or taxi availability, fares or traffic predictions.

**Transitous' hosted service is for light, non-commercial open-source use; light prototype testing before publication is permitted.** Its default instance is used only when this API is accessed on localhost. For wider/commercial use, self-host MOTIS with appropriate operator feeds and set `LOCAL_TRANSIT_BASE_URL` to your server. The route path is `/api/v5/plan`. Photon permits occasional prototype searches; self-host or arrange capacity before scaling. No messages have been sent to provider maintainers and no deployment was performed.

## Accuracy and current coverage

- Train stations are matched by actual codes. Station-only Photon lookup supplies map locations; curated city-centre coordinates are not used as entrances. Known boarding/deboarding overrides are respected.
- The existing bus API lacks service-specific pickup/drop-off points. Those remain unresolved, with an inline place selector on the card. A bus city's railway station is never used as its bus stop.
- Transfers are evaluated using actual route arrival against next boarding deadline, a configurable boarding allowance and a labelled 10-minute exit allowance. Failed connections are flagged on the card; existing intercity search ranking is not rerun using local details.
- Same-station train changes need an indoor path/operational platform source; same-train ticket splits do not require leaving the train. Mock/gap candidates cannot acquire a reliable timing plan.
- Current Delhi local buses come from the downloaded feed. The free hosted router's India feeds do not establish comprehensive metro coverage. The DMRC feed listed in the public catalog was expired at inspection and is not treated as a current metro timetable. Walking/road-only results do not imply there are no buses/metros.
- Existing RAG document snippets are matched to exact station aliases and displayed inline with page links and historical caveats. Coverage is still small; missing documents are shown as unknown. PDFs do not supply live platform assignments, lift status or departure times.
- Multi-city tabs attach the home leg only to the first trip segment and final-address leg only to the last. Independently searched multi-city options are not automatically joined into one confirmed itinerary.

## Verification

`npm run rag:test` includes door-to-door timing, bus-to-train transfer rejection, missing-stop handling, overnight service days, calendar exceptions, placeholder exclusion, date validation and source retrieval checks.

The city-to-city pipeline also has completion safeguards: ranking selects four distinct alternatives with a linear scan rather than deduplicating the entire candidate set quadratically. Optional fare-page lookup uses at most 20 new requests and a six-second total budget, with three-second individual timeouts; cached fares remain usable and missing fares keep the existing batch-estimate/unknown fallback. Routes are not removed to enforce this fare budget. Availability requests have a 15-second timeout. Streaming progress reflects actual stages, server errors reach the UI, and server/client deadlines prevent indefinite loaders. Regression coverage includes 130,000 ranking candidates and 1,035 available fare legs.

API: `POST /api/journey/details` takes a date, the actual intercity legs, `preferences` (selected origin/destination coordinates and `boardingBufferMin`), and optional per-card stop overrides keyed `0-from`, `0-to`, etc. Results are private/no-store. No private addresses are added to the existing city-to-city search cache.
