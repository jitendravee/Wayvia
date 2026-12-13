import {
  apiError,
  jsonBody,
  privateHeaders,
  sameOrigin,
  session,
} from "@/lib/platform/http";
import { readRecord } from "@/lib/platform/store";
import { updateTrip } from "@/lib/trips/service";
import type { ActiveTrip } from "@/lib/trips/types";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params,
    auth = session(request);
  const trip = await readRecord<ActiveTrip>(id, auth.owner, "trip");
  return trip
    ? Response.json(trip, { headers: privateHeaders() })
    : Response.json({ error: "Trip not found" }, { status: 404 });
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!sameOrigin(request))
    return Response.json(
      { error: "Cross-origin request rejected" },
      { status: 403 },
    );
  try {
    const { id } = await params,
      auth = session(request),
      trip = await readRecord<ActiveTrip>(id, auth.owner, "trip");
    if (!trip)
      return Response.json({ error: "Trip not found" }, { status: 404 });
    return Response.json(await updateTrip(trip, await jsonBody(request)), {
      headers: privateHeaders(),
    });
  } catch (e) {
    return apiError(e);
  }
}
