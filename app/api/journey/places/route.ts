import { findPlaces } from "@/lib/door-to-door/free-provider";
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const text = await request.text();
    if (text.length > 1024) return Response.json({ error: "Search is too long" }, { status: 413, headers });
    const { query } = JSON.parse(text);
    if (typeof query !== "string" || query.trim().length < 3 || query.length > 300) return Response.json({ error: "Enter a place or street address (3–300 characters)." }, { status: 400, headers });
    return Response.json({ places: await findPlaces(query.trim()) }, { headers });
  } catch { return Response.json({ error: "Place search unavailable. You can enter latitude,longitude instead." }, { status: 503, headers }); }
}
