import { readRecord } from "@/lib/platform/store";
import { privateHeaders, session } from "@/lib/platform/http";
import type { ActiveTrip } from "@/lib/trips/types";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params,
    auth = session(request);
  if (!(await readRecord<ActiveTrip>(id, auth.owner, "trip")))
    return Response.json({ error: "Trip not found" }, { status: 404 });
  let cancelled = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let version = 0;
      const end = Date.now() + 55000;
      try {
        while (!cancelled && !request.signal.aborted && Date.now() < end) {
          const record = await readRecord<ActiveTrip>(id, auth.owner, "trip");
          if (!record) break;
          if (record.version !== version) {
            version = record.version;
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ version, state: record.value.state, events: record.value.events.slice(-10), proposalAvailable: !!record.value.proposal })}\n\n`,
              ),
            );
          } else controller.enqueue(encoder.encode(": heartbeat\n\n"));
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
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
