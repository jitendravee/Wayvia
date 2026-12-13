import type { GuideChunk, GuideIndex } from "./types";

const STOP = new Set("a an the to of is are can i me my how which what where from for at in and please do does with get go reach station delhi new airport metro".split(" "));
export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((word) => ({ elevators: "lift", elevator: "lift", lifts: "lift", gates: "gate", entrances: "entrance", accessible: "accessibility", wheelchair: "accessibility", t1: "terminal", t3: "terminal" })[word] ?? word)
    .filter((word) => !STOP.has(word));
}

export function needsLiveData(question: string): boolean {
  return /\b(platforms?|delays?|delayed|cancell?ed|next\s+(train|metro|bus)|live|today|tonight|now|currently|real.?time|missed|running|depart\w*|arriv\w*|schedule\w*|timetable|timings?|frequency|last train|first train|what time|when|leaves?|open|closed|working|available)\b/i.test(question);
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return 0;
  const dot = a.reduce((sum, v, i) => sum + v * b[i], 0);
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? dot / norm : 0;
}

/** Entity filter is mandatory. Keyword gate prevents semantic similarity from inventing coverage. */
export function retrieve(index: GuideIndex, entityId: string, question: string, vector?: number[]): GuideChunk[] {
  const query = [...new Set(tokens(question))];
  if (!query.length) return [];
  const candidates = index.chunks.filter((chunk) => chunk.entityIds.includes(entityId));
  return candidates.map((chunk) => {
    const words = tokens(chunk.text);
    const score = query.reduce((sum, term) => {
      const count = words.filter((word) => word === term).length;
      const df = candidates.filter((candidate) => tokens(candidate.text).includes(term)).length;
      return sum + (count ? Math.log(1 + candidates.length / (1 + df)) * count / (count + 1.2) : 0);
    }, 0);
    return { chunk, lexical: score, score: score + (vector && chunk.embedding ? Math.max(0, cosine(vector, chunk.embedding)) : 0) };
  }).filter((item) => item.lexical > 0).sort((a, b) => b.score - a.score).slice(0, 3).map((item) => item.chunk);
}
