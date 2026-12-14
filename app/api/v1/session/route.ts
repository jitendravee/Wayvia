import { session, privateHeaders } from "@/lib/platform/http";
export async function GET(request: Request) {
  const auth = session(request);
  return Response.json(
    { ready: true },
    { headers: privateHeaders(auth.cookie) },
  );
}
