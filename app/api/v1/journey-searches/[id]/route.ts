import { session, privateHeaders } from "@/lib/platform/http";
import { readRecord } from "@/lib/platform/store";
import type { SearchJob } from "@/lib/platform/searches";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const auth = session(request);
  const record = await readRecord<SearchJob>(id, auth.owner, "search");
  if (!record)
    return Response.json({ error: "Search not found" }, { status: 404 });
  return Response.json(
    {
      id,
      status: record.value.status,
      progress: record.value.events.at(-1),
      result: record.value.result,
      error: record.value.error,
    },
    { headers: privateHeaders() },
  );
}
