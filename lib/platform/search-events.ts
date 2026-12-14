import type { SearchJob } from "./searches";
/** An event connection has a shorter lifetime than its durable search. Rotation and
 * temporary storage failures request a reconnect; only a failed job is terminal. */
export function searchEventStream(
  read: () => Promise<SearchJob | null>,
  signal: AbortSignal,
  options: { durationMs?: number; pollMs?: number } = {},
) {
  const encoder = new TextEncoder();
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: unknown) => {
        if (!cancelled)
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(value)}\n\n`),
          );
      };
      let seen = 0;
      const end = Date.now() + (options.durationMs ?? 25000);
      try {
        while (!cancelled && !signal.aborted && Date.now() < end) {
          const job = await read();
          if (!job) {
            send({ step: -1, error: "Search not found or expired" });
            return;
          }
          for (const event of job.events.slice(seen))
            send({ ...event, label: event.detail });
          seen = job.events.length;
          if (job.status === "complete") {
            send({ step: 5, complete: true, result: job.result });
            return;
          }
          if (job.status === "failed") {
            send({ step: -1, error: job.error || "Search failed" });
            return;
          }
          if (!cancelled) controller.enqueue(encoder.encode(": heartbeat\n\n"));
          await new Promise((resolve) =>
            setTimeout(resolve, options.pollMs ?? 700),
          );
        }
        if (!cancelled && !signal.aborted) send({ reconnect: true });
      } catch {
        if (!cancelled && !signal.aborted) send({ reconnect: true });
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
    },
  });
}
