import type { AnnotatedJourney } from "../../app/types";
import { journeySeatStatus, journeySignature } from "../score";

/** Keep global seat-first order, deduplicate, and never promote an infeasible route. */
export function leadingAvailableJourneys(
  journeys: AnnotatedJourney[],
  limit = 5,
) {
  const seen = new Set<string>();
  return journeys
    .filter((journey) => {
      const key = journeySignature(journey);
      if (
        seen.has(key) ||
        journeySeatStatus(journey) !== "available" ||
        journey.connectionSupport === "infeasible"
      )
        return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}
