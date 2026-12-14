import { answerGuide, readIndex } from "@/lib/station-rag/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const index = await readIndex();
    return Response.json({ entities: index.entities, builtAt: index.builtAt, chunks: index.chunks.length, embeddingModel: index.embeddingModel ?? null, chatModel: process.env.RAG_CHAT_MODEL ?? null,
      sources: index.sources.map(({ id, title, url, historical, note, retrievedAt, sha256 }) => ({ id, title, url, historical, note, retrievedAt, sha256 })) }, { headers });
  } catch {
    return Response.json({ error: "Local index unavailable. Run npm run rag:ingest." }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length")) > 8192) return Response.json({ error: "Question too large" }, { status: 413, headers });
  let body;
  try {
    // Bound even chunked bodies without a Content-Length.
    const reader = request.body?.getReader();
    let text = "";
    const decoder = new TextDecoder();
    if (!reader) throw new Error("Missing body");
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > 8192) { await reader.cancel(); throw new Error("Body too large"); }
    }
    body = JSON.parse(text + decoder.decode());
  } catch { return Response.json({ error: "Provide a small JSON question and entityId." }, { status: 400, headers }); }
  if (!body || typeof body.question !== "string" || !body.question.trim() || body.question.length > 500 || typeof body.entityId !== "string") {
    return Response.json({ error: "Choose a station and enter a question of 1–500 characters." }, { status: 400, headers });
  }
  try {
    const index = await readIndex();
    if (!index.entities.some((entity) => entity.id === body.entityId)) return Response.json({ error: "This station is not covered by the pilot." }, { status: 400, headers });
    return Response.json(await answerGuide(body.entityId, body.question.trim()), { headers });
  } catch { return Response.json({ error: "Local index unavailable. Run npm run rag:ingest." }, { status: 503, headers }); }
}
