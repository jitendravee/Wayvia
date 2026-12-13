import { after } from "next/server";
import {
  apiError,
  jsonBody,
  privateHeaders,
  sameOrigin,
  session,
} from "@/lib/platform/http";
import { createSearch, executeSearch } from "@/lib/platform/searches";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!sameOrigin(request))
    return Response.json(
      { error: "Cross-origin request rejected" },
      { status: 403 },
    );
  try {
    const auth = session(request);
    const record = await createSearch(auth.owner, await jsonBody(request));
    if (process.env.REDIS_URL) {
      const { enqueueSearch } = await import("@/lib/platform/queue");
      await enqueueSearch(record.id, auth.owner);
    } else after(() => executeSearch(record.id, auth.owner));
    return Response.json(
      {
        id: record.id,
        status: record.value.status,
        eventsUrl: `/api/v1/journey-searches/${record.id}/events`,
      },
      { status: 202, headers: privateHeaders(auth.cookie) },
    );
  } catch (e) {
    return apiError(e);
  }
}
