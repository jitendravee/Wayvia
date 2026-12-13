import { tokens } from "./retrieval";
import { database } from "../platform/store";
import { embed } from "./ollama";
import type { GuideEvidence } from "./types";
/** Entity-scoped hybrid retrieval. The lexical gate also applies when vectors are enabled. */
export async function retrieveDatabaseEvidence(
  entityId: string,
  question: string,
): Promise<GuideEvidence[] | null> {
  const db = database();
  if (!db) return null;
  try {
    const vectorReady = process.env.RAG_EMBED_MODEL
      ? await db.query("SELECT 1 FROM pg_extension WHERE extname='vector'")
      : null;
    let vector: number[] | undefined;
    if (vectorReady?.rowCount)
      try {
        [vector] = await embed(question, process.env.RAG_EMBED_MODEL!);
      } catch {}
    const terms = [...new Set(tokens(question))].slice(0, 30);
    if (!terms.length) return [];
    const values: unknown[] = [entityId, terms.join(" | ")];
    let order = "ts_rank(search_text,to_tsquery('simple',$2)) DESC";
    if (vector?.length === 384) {
      values.push(JSON.stringify(vector));
      order =
        "(ts_rank(search_text,to_tsquery('simple',$2)) + COALESCE(1-(embedding_vector <=> $3::vector),0)) DESC";
    }
    const rows = await db.query(
      `SELECT id,body,metadata FROM evidence_chunks WHERE $1=ANY(entity_ids) AND search_text @@ to_tsquery('simple',$2) ORDER BY ${order} LIMIT 3`,
      values,
    );
    return rows.rows.map((r) => {
      const s = r.metadata.source;
      return {
        id: r.id,
        text: r.body,
        title: s.title,
        publisher: s.publisher,
        url: s.url + (r.metadata.page ? `#page=${r.metadata.page}` : ""),
        page: r.metadata.page,
        historical: s.historical,
        note: s.note,
        retrievedAt: s.retrievedAt,
      };
    });
  } catch {
    return null;
  }
}
