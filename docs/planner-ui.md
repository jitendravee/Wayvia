# Planner UI redesign

The planner presents routes to compare and one selected journey to understand. Available-seat ranking remains a server responsibility. The redesign changes how those results are understood, without changing the ranking groups or booking contract.

## Reference review

Public references reviewed:

- [Transit, simplified — Sandra Shinto, Dribbble](https://dribbble.com/shots/27676327-Transit-simplified): progressive information, clear service status and map-oriented transit discovery.
- [Clean Map UI Concept for Urban Mobility — Anna Bachl, Dribbble](https://dribbble.com/shots/27092676-Clean-Map-UI-Concept-for-Urban-Mobility): quiet map styling, readable route summaries and a mobile map with a contextual detail panel. The public preview image was inspected.
- [Mobbin's Transit screen collection](https://mobbin.com/apps/transit-ios-31a9515e-f215-4553-b159-4184a0b908c0/2454b180-000f-46fa-ab28-b3c5c16f5908/screens) was requested but was inaccessible through the connected tools. Private screens were not inspected or copied.

The implementation uses original Wayvaya layouts, existing product colours, Lucide icons and OpenStreetMap tiles. No reference screenshots or branded assets are shipped.

## Changes

| Previous problem                                                 | New behaviour                                                                              | Purpose                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Long search form above every result                              | Search becomes an editable route/date summary after completion                             | Put the route comparison and map in view           |
| Every card repeats a full timeline and many badges               | Compact cards show seat status, times, dates, service sequence and fare                    | Compare options quickly                            |
| Overview map is detached from the selected details               | One selected card controls the map and itinerary panel                                     | Keep one clear journey context                     |
| Mobile jumps between a long list and disconnected map            | Route/map controls plus an accessible itinerary bottom sheet                               | Keep the map useful without squeezing the timeline |
| Local steps, prices and source caveats all compete for attention | Time-column timeline, separate service sections, practical tip and expandable source notes | Reveal detail where it is useful                   |
| Loading graphic claims unavailable provider capabilities         | Four stages follow actual route, seat, fare and local-check events                         | Show honest progress                               |

## Interaction

The journey planner now has one From and one To autocomplete for cities, stations, addresses and landmarks, followed by the intercity departure date and Search. Suggestions open while typing; selecting a landmark carries its named point and administrative city together. There is no separate doorstep-entry panel or per-field Find button. City/station selections without a geocoded point remain intercity-only; city centroids never masquerade as doorsteps. Exact entrances can still be refined inside the selected itinerary.

The city shown beneath each selected place is the routing endpoint. Changing its text immediately clears the selected city and point until another suggestion is chosen. Swap exchanges both city endpoints and their private locations. Keyboard users can move through suggestions with arrow keys, select with Enter, close with Escape, and clear either field. Current location is an explicit action in the From menu. Options contains via cities, onward departure dates, walking, boarding and accessibility preferences. Via stops do not replace the outer destination.

Desktop uses compact cards on the left and a sticky selected-journey panel on the right. A card selects the map; its Journey details button opens the step-by-step view. Map and timeline tabs keep the same selected route. A local step's map action focuses that connection's real geometry.

Below 1024 px, a map preview accompanies the route list. Map mode expands the map and retains an option preview. Journey details open a native modal bottom sheet with focus containment, a close button, Escape handling and restored page scrolling. Tabs support arrow keys, and selected cards expose their state to assistive technology. Reduced-motion preferences use the existing global rules.

Saving remains separate from purchasing. Saved state and local-point refinements survive switching between cards during a search. Addresses remain excluded from shared search URLs.

## Data honesty

Rail lines on the map are explicitly schematic stop-to-stop connections, not exact railway tracks. Local polylines use the actual geometry returned by the local router. Missing geometry is not replaced with an invented path. Missing station coordinates are disclosed, and all services remain available in the timeline. Physical boarding/alighting stations override ticket endpoints on the map.

Card timing uses door-to-door departure, arrival and duration only when all are present. A partial first-mile result cannot supply a departure time alongside an intercity duration. Departure/arrival dates make midnight and next-day travel explicit. Local connection quality remains distinct from reported seat availability. Coverage limits, stale checks and provider warnings remain accessible in Coverage & search notes and the relevant timeline section.

## Verification

The unified-search regressions cover landmark-to-city inference, ignoring misleading POI names and district fields, city-only searches without fabricated doorstep coordinates, invalid/foreign features and via-city leg dates. A real-data browser check selects Gateway of India and Sabarmati Riverfront Road, verifies Mumbai/Ahmedabad and both coordinates in the actual search request, and reaches journey cards. It also checks keyboard selection, swapping precise places, editing invalidation, address-free shared URLs, and the compact 390px mobile layout.

`npm run platform:test` includes regressions for partial door timing, IST date rollover, actual local geometry and physical boarding points. Existing availability-first and timeout regressions remain applicable. Real-data browser checks cover Mumbai to Ahmedabad, selecting options, focusing a local map, viewing timelines, editing the search, saving a journey, mobile map/list switching, modal keyboard behaviour and horizontal overflow.

## Place lookup

`POST /api/journey/endpoints` accepts a query or a selected point and returns suggestions with the city metadata retained from [Photon](https://github.com/komoot/photon/blob/master/docs/api-v1.md). The existing eRail station directory supplies city/station fallbacks. Two-character station codes use the directory alone; address search starts at three characters after a 500ms client debounce. Requests use private, no-store responses and place text is sent in POST bodies. The server has bounded in-memory caching and request deduplication; Photon shares the existing serialized 200-request/day prototype budget. Set `PHOTON_URL` for a self-hosted instance when scaling.

Selecting a place without city metadata, pasting coordinates or requesting current location uses a small-radius reverse lookup. It must obtain city metadata from a nearby address; there is no nearest-major-city guess. Failures retain an unconfirmed input and ask for another named place. Public geocoder coverage and regional local-routing coverage remain separate concerns.
