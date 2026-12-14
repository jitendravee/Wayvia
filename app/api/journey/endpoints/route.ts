import { z } from "zod";
import { jsonBody, privateHeaders, sameOrigin } from "@/lib/platform/http";
import {
  resolveEndpoint,
  searchEndpoints,
} from "@/lib/journey/endpoint-lookup";

const input = z.union([
  z.object({ query: z.string().trim().min(2).max(300) }).strict(),
  z
    .object({
      point: z
        .object({
          label: z.string().trim().min(1).max(500),
          lat: z.number().finite().min(-90).max(90),
          lon: z.number().finite().min(-180).max(180),
        })
        .strict(),
    })
    .strict(),
]);

export async function POST(request: Request) {
  const headers = privateHeaders();
  if (!sameOrigin(request))
    return Response.json({ error: "Invalid origin" }, { status: 403, headers });
  let body;
  try {
    body = input.parse(await jsonBody(request, 2048));
  } catch {
    return Response.json(
      { error: "Choose a place or enter at least two characters." },
      { status: 400, headers },
    );
  }
  try {
    return Response.json(
      "query" in body
        ? await searchEndpoints(body.query)
        : { place: await resolveEndpoint(body.point) },
      { headers },
    );
  } catch {
    return Response.json(
      {
        error:
          "We couldn’t identify this place’s city. Try a nearby named address or landmark.",
      },
      { status: 503, headers },
    );
  }
}
