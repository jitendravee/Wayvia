# Journey filters, cards and route comparison

Transport selects **intercity** services. Local access and final connections can use other modes.

| View          | Shared journey filters                                                          | Train class / quota                          | Connection coverage                                      |
| ------------- | ------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------- |
| All transport | Available seats, changes, departure/arrival in IST, intercity fare and duration | Apply to train segments only                 | Up to three changes for rail; bus combinations up to two |
| Train         | Same shared filters                                                             | Class-specific seats and fares, quota        | Rail junction and search-depth controls                  |
| Bus           | Same shared filters                                                             | Hidden; previous rail preferences remembered | Up to two changes                                        |
| Train + bus   | Same shared filters                                                             | Apply to train segments only                 | Both modes required; direct-only cannot remain selected  |

Changing class, quota or search coverage keeps other applicable filters and returns to page 1. Reset clears result filters within the selected transport and preserves class and quota. Choosing a higher change limit widens search depth; reducing search depth also lowers an incompatible result change limit. The share URL keeps rail settings and transport aligned. Editing a route starts with those remembered settings.

All filters run on the server before pagination. Sorts stay within seat-availability groups. Fare limits exclude unpriced journeys and local costs. Duration limits include intercity waits, with local access and final connections excluded. Time windows apply to the first/last intercity services, including arrivals after midnight.

The initial query response is reused only for the same request, including class, quota, depth, modes and page. This prevents a 3A response from being inserted into an SL query's cache.

Cards show every service's physical boarding/alighting endpoints, dates, seat status, and the scheduled time between services. A cross-station or bus connection has a **transfer window**, which includes local movement and boarding; it is not a guarantee of usable waiting time. Same-train split tickets show a halt and a seat/coach-change note.

`overviewJourneys` carries the first five unique available-seat journeys from the complete filtered ranking, before pagination. Infeasible connections, zero seats, RAC, waitlists and unknown seat statuses cannot enter that list. Selection uses the same journey signature as cards; selecting a global option from a later page returns to page 1. The selected journey still has its own map and full timeline.

Maps use the existing verified-stop/local-geometry model. Intercity lines are schematic. Missing bus coordinates are disclosed rather than replaced with railway pins. Overlapping routes remain selectable from the numbered legend.

## Verification

- `npm run platform:test` covers state transitions, exact initial-query matching, budgets, date rollover, transfers, strict seat ranking and honest map coordinates.
- `python3 scripts/ui/journey-filters.py --base-url http://localhost:3018` exercises desktop/mobile controls, quota and class changes, transport switching, reset, map/card selection across pages and the mobile itinerary dialog. It needs Python Playwright with Chromium. Requests use deterministic browser fixtures and do not contact providers or write trip data.
- `npm run build -- --webpack` validates the production bundle and types.
