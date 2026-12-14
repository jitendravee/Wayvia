import type { AnnotatedJourney } from "../availability";
import { rankJourneys, type JourneySort } from "../score";
/** Door feasibility and seat grouping share exactly the same policy as intercity ranking. */
export function rankDoorJourneys(
  journeys: AnnotatedJourney[],
  sort: JourneySort = "best",
) {
  return rankJourneys(journeys, sort);
}
