import { coverage } from "@/lib/transit/coverage";
export async function GET() {
  return Response.json(await coverage(), {
    headers: { "Cache-Control": "public, max-age=60" },
  });
}
