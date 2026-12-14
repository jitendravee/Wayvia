"use client";
import type { SearchResponse } from "@/app/types";
import { readSearchStream, SearchStreamError } from "../journey/searchStream";
let ready: Promise<void> | undefined;
export function ensureSession() {
  return (ready ??= fetch("/api/v1/session")
    .then((r) => {
      if (!r.ok) throw new Error("Session unavailable");
    })
    .catch((e) => {
      ready = undefined;
      throw e;
    }));
}
export async function plannedJourney(
  input: unknown,
  signal?: AbortSignal,
  onProgress?: (step: number, detail?: string) => void,
): Promise<SearchResponse> {
  await ensureSession();
  const created = await fetch("/api/v1/journey-searches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  const job = await created.json();
  if (!created.ok)
    throw new Error(
      typeof job.error === "string"
        ? job.error
        : "Check your search details and try again.",
    );
  try {
    const response = await fetch(job.eventsUrl, { signal });
    const result = await readSearchStream(response, (step, detail) =>
      onProgress?.(step, detail),
    );
    if (result) return result;
  } catch (error) {
    if (signal?.aborted || error instanceof SearchStreamError) throw error;
  }
  // Reconnect to the same durable search rather than starting a second provider fan-out.
  const end = Date.now() + 90000;
  let lastProgressAt: string | undefined;
  while (Date.now() < end) {
    signal?.throwIfAborted();
    const response = await fetch(`/api/v1/journey-searches/${job.id}`, {
      signal,
    });
    const state = await response.json();
    if (!response.ok) throw new Error(state.error || "Search unavailable");
    if (
      state.progress?.at !== lastProgressAt &&
      typeof state.progress?.step === "number"
    ) {
      lastProgressAt = state.progress.at;
      onProgress?.(state.progress.step, state.progress.detail);
    }
    if (state.status === "complete") return state.result;
    if (state.status === "failed")
      throw new Error(state.error || "Search failed");
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, 800);
      function abort() {
        clearTimeout(timer);
        reject(signal?.reason);
      }
      signal?.addEventListener("abort", abort, { once: true });
    });
  }
  throw new Error("Search timed out. Try fewer connections.");
}
