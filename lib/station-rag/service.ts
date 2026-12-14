import { readFile } from "node:fs/promises";
import path from "node:path";
import { embed, selectEvidence } from "./ollama";
import { needsLiveData, retrieve } from "./retrieval";
import type { GuideAnswer, GuideIndex } from "./types";

// Read each request so local re-ingestion takes effect without restarting Next.
export async function readIndex(): Promise<GuideIndex> {
  return JSON.parse(await readFile(path.join(process.cwd(), "data/station-rag/index.json"), "utf8"));
}

export async function answerGuide(entityId: string, question: string): Promise<GuideAnswer> {
  const index = await readIndex();
  if (!index.entities.some((entity) => entity.id === entityId)) throw new Error("Unknown station");
  if (needsLiveData(question)) return {
    status: "live_required", mode: "source-excerpts", retrieval: "keyword", evidence: [],
    message: "Documents cannot confirm current platforms, departures, delays, cancellations, or missed connections. Use the separate train-status check below. Live metro and bus feeds are not connected in this pilot.",
  };
  let vector: number[] | undefined;
  let notice: string | undefined;
  if (index.embeddingModel) {
    try { [vector] = await embed(question, index.embeddingModel); }
    catch { notice = "Local embeddings unavailable. Showing keyword matches."; }
  }
  const chunks = retrieve(index, entityId, question, vector);
  let selected = chunks;
  let mode: GuideAnswer["mode"] = "source-excerpts";
  if (process.env.RAG_CHAT_MODEL && chunks.length) {
    try {
      const ids = await selectEvidence(question, chunks);
      selected = ids.map((id) => chunks.find((chunk) => chunk.id === id)!);
      mode = "local-model";
    } catch { notice = "Local answer model unavailable or returned invalid citations. Showing source excerpts."; }
  }
  return {
    status: selected.length ? "evidence" : "unknown", mode, retrieval: vector ? "hybrid" : "keyword", notice,
    message: selected.length
      ? "These source passages may help. They describe published access information, not a verified walking route. Confirm gates and lift availability with station staff."
      : "The local documents do not contain enough evidence for this question. Try a question about metro access, entrances, or lifts. No route or facility has been inferred.",
    evidence: selected.map((chunk) => {
      const source = index.sources.find((item) => item.id === chunk.sourceId)!;
      return { id: chunk.id, text: chunk.text, title: source.title, publisher: source.publisher, url: source.url + (chunk.page ? `#page=${chunk.page}` : ""), page: chunk.page, historical: source.historical, note: source.note, retrievedAt: source.retrievedAt };
    }),
  };
}
