import { buildDoorPlan } from "@/lib/door-to-door/service";
import { validRequest } from "@/lib/door-to-door/validation";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: Request) {
  try {
    const reader = request.body?.getReader();
    if (!reader)
      return Response.json(
        { error: "Missing journey" },
        { status: 400, headers },
      );
    const parts: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 20_000) {
        await reader.cancel();
        return Response.json(
          { error: "Journey too large" },
          { status: 413, headers },
        );
      }
      parts.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(parts).toString());
    if (!validRequest(body))
      return Response.json(
        {
          error:
            "Choose valid locations, date, legs and a 10–180 minute boarding allowance.",
        },
        { status: 400, headers },
      );
    return Response.json(await buildDoorPlan(body), { headers });
  } catch {
    return Response.json(
      { error: "Unable to build local journey details. Try again." },
      { status: 503, headers },
    );
  }
}
