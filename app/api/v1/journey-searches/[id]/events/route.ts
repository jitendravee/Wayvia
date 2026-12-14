import { session, privateHeaders } from "@/lib/platform/http";
import { readRecord } from "@/lib/platform/store";
import type { SearchJob } from "@/lib/platform/searches";
import { searchEventStream } from "@/lib/platform/search-events";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params,
    auth = session(request);
  if (!(await readRecord<SearchJob>(id, auth.owner, "search")))
    return Response.json({ error: "Search not found" }, { status: 404 });
  const stream = searchEventStream(
    async () =>
      (await readRecord<SearchJob>(id, auth.owner, "search"))?.value || null,
    request.signal,
  );
  return new Response(stream, {
    headers: {
      ...privateHeaders(),
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
