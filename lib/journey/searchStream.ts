import type { SearchResponse } from "../../app/types";

export class SearchStreamError extends Error {}
/** Parse SSE separately from event handling so server errors cannot be swallowed as malformed JSON. */
export async function readSearchStream(response: Response, onProgress: (step: number, detail?: string) => void): Promise<SearchResponse | null> {
  if (!response.ok || !response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  function event(block: string): SearchResponse | null {
    const text = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!text) return null;
    let data;
    try { data = JSON.parse(text); } catch { return null; }
    if (!data || typeof data !== "object") return null;
    if (typeof data.error === "string") throw new SearchStreamError(data.error);
    if (data.complete && data.result) return data.result as SearchResponse;
    if (typeof data.step === "number") onProgress(data.step, data.detail);
    return null;
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const result = event(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
        if (result) return result;
      }
      if (done) return buffer.trim() ? event(buffer) : null;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
