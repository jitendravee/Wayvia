import { randomBytes } from "node:crypto";
import { ownerHash } from "./store";

export function session(request: Request) {
  const existing = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)wayvaya_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  const token = existing || randomBytes(32).toString("hex");
  return {
    owner: ownerHash(token),
    cookie: existing
      ? undefined
      : `wayvaya_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`,
  };
}
export function privateHeaders(cookie?: string) {
  return {
    "Cache-Control": "private, no-store",
    ...(cookie ? { "Set-Cookie": cookie } : {}),
  };
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}
export async function jsonBody(
  request: Request,
  maxBytes = 150_000,
): Promise<unknown> {
  if (Number(request.headers.get("content-length") || 0) > maxBytes)
    throw new Error("Request too large");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing request body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Request too large");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
export function apiError(error: unknown) {
  const message = error instanceof Error ? error.message : "Request failed";
  return Response.json(
    {
      error:
        message === "CONFLICT"
          ? "This trip changed. Refresh before trying again."
          : message,
    },
    { status: message === "CONFLICT" ? 409 : 400, headers: privateHeaders() },
  );
}
