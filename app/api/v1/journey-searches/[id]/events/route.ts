import { session, privateHeaders } from "@/lib/platform/http";
import { readRecord } from "@/lib/platform/store";
import type { SearchJob } from "@/lib/platform/searches";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params,
    auth = session(request);
  if (!(await readRecord<SearchJob>(id, auth.owner, "search")))
    return Response.json({ error: "Search not found" }, { status: 404 });
  const encoder = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (value: unknown) => {
        if (!cancelled)
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(value)}\n\n`),
          );
      };
      let seen = 0;
      const end = Date.now() + 75000;
      try {
        while (!cancelled && !request.signal.aborted && Date.now() < end) {
          const r = await readRecord<SearchJob>(id, auth.owner, "search");
          if (!r) break;
          for (const event of r.value.events.slice(seen))
            send({ ...event, label: event.detail });
          seen = r.value.events.length;
          if (r.value.status === "complete") {
            send({ step: 5, complete: true, result: r.value.result });
            return;
          }
          if (r.value.status === "failed") {
            send({ step: -1, error: r.value.error });
            return;
          }
          controller.enqueue(encoder.encode(": heartbeat\n\n"));
          await new Promise((resolve) => setTimeout(resolve, 700));
        }
        if (!cancelled && !request.signal.aborted)
          send({
            step: -1,
            error: "Search updates timed out. Retry the search.",
          });
      } catch {
        if (!cancelled) send({ step: -1, error: "Search updates interrupted" });
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(stream, {
    headers: {
      ...privateHeaders(),
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
}
