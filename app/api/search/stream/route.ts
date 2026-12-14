import { NextRequest } from "next/server";
import { runJourneySearch, parseCommonParams } from "@/lib/searchJourney";

export const dynamic = "force-dynamic";

interface ProgressEvent {
  step: number;
  id: string;
  label: string;
  detail: string;
  hubs?: string[];
  complete?: boolean;
  result?: unknown;
  error?: string;
}

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const from = (searchParams.get("from") ?? "").trim();
  const to = (searchParams.get("to") ?? "").trim();
  const date = (searchParams.get("date") ?? "").trim();

  if (!from || !to || !date) {
    return new Response(
      JSON.stringify({ error: "from, to, and date are required" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  if (from.toLowerCase() === to.toLowerCase()) {
    return new Response(
      JSON.stringify({ error: "from and to can't be the same place." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const {
    travelClass,
    quota,
    maxHubs,
    maxConnections,
    pageSize,
    modes,
    sort,
    connections,
    confirmedOnly,
    departure,
    arrival,
    maxFare,
    maxDuration,
    transport,
  } = parseCommonParams(searchParams);
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const encoder = new TextEncoder();

  let closed = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: ProgressEvent) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); } catch { closed = true; }
      };
      const close = () => { if (!closed) { closed = true; controller.close(); } };
      const onAbort = () => close();
      req.signal.addEventListener("abort", onAbort, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        send({ step: 0, id: "direct_routes", label: "Checking direct routes", detail: `Searching ${from} → ${to} on ${date}…` });
        const result = await Promise.race([
          runJourneySearch({
            from, to, date, travelClass, quota, maxHubs, maxConnections, page, pageSize,
            modes, sort, connections, confirmedOnly, departure, arrival, maxFare, maxDuration, transport,
            onProgress: ({ step, detail }) => send({ step, id: ["direct_routes", "nearby_connections", "availability", "prices", "best_combination"][step] || "search", label: detail, detail }),
          }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Search timed out. Please try fewer connections or retry.")), 75000); }),
        ]);
        send({ step: 5, id: "complete", label: "Complete", detail: "Search complete", complete: true, result });
      } catch (err) {
        console.error("GET /api/search/stream error:", err);
        send({ step: -1, id: "error", label: "Error", detail: "Search failed", error: err instanceof Error ? err.message : "Search failed. Please try again." });
      } finally {
        clearTimeout(timer);
        req.signal.removeEventListener("abort", onAbort);
        close();
      }
    },
    cancel() { closed = true; },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

