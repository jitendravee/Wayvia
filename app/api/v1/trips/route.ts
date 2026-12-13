import {
  apiError,
  jsonBody,
  privateHeaders,
  sameOrigin,
  session,
} from "@/lib/platform/http";
import { listRecords } from "@/lib/platform/store";
import { selectTrip } from "@/lib/trips/service";
import type { ActiveTrip } from "@/lib/trips/types";
export async function GET(request: Request) {
  const auth = session(request);
  const trips = await listRecords<ActiveTrip>(auth.owner, "trip");
  return Response.json({ trips }, { headers: privateHeaders(auth.cookie) });
}
export async function POST(request: Request) {
  if (!sameOrigin(request))
    return Response.json(
      { error: "Cross-origin request rejected" },
      { status: 403 },
    );
  try {
    const auth = session(request),
      trip = await selectTrip(auth.owner, await jsonBody(request));
    return Response.json(trip, {
      status: 201,
      headers: privateHeaders(auth.cookie),
    });
  } catch (e) {
    return apiError(e);
  }
}
