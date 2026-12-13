import { z } from "zod";
import {
  apiError,
  jsonBody,
  privateHeaders,
  sameOrigin,
  session,
} from "@/lib/platform/http";
import { putRecord, readRecord } from "@/lib/platform/store";
import type { ActiveTrip } from "@/lib/trips/types";
import { notificationsConfigured } from "@/lib/trips/notifications";
const subscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine((s) => {
      const u = new URL(s);
      return (
        u.protocol === "https:" &&
        !u.username &&
        !u.password &&
        (!u.port || u.port === "443") &&
        (/(^|\.)fcm\.googleapis\.com$/.test(u.hostname) ||
          /(^|\.)push\.services\.mozilla\.com$/.test(u.hostname) ||
          /(^|\.)notify\.windows\.com$/.test(u.hostname) ||
          /(^|\.)push\.apple\.com$/.test(u.hostname))
      );
    }),
  keys: z.object({
    p256dh: z.string().regex(/^[a-zA-Z0-9_=-]{80,140}$/),
    auth: z.string().regex(/^[a-zA-Z0-9_=-]{16,60}$/),
  }),
});
export async function GET() {
  return Response.json(
    {
      enabled: notificationsConfigured(),
      publicKey: process.env.VAPID_PUBLIC_KEY || null,
    },
    { headers: privateHeaders() },
  );
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!sameOrigin(request))
    return Response.json(
      { error: "Cross-origin request rejected" },
      { status: 403 },
    );
  try {
    if (!notificationsConfigured())
      throw new Error("Push notifications are not configured on this server.");
    const { id } = await params,
      auth = session(request),
      record = await readRecord<ActiveTrip>(id, auth.owner, "trip");
    if (!record)
      return Response.json({ error: "Trip not found" }, { status: 404 });
    const notification = subscriptionSchema.parse(await jsonBody(request));
    await putRecord(
      {
        ...record,
        version: record.version + 1,
        updatedAt: new Date().toISOString(),
        value: { ...record.value, notification },
      },
      record.version,
    );
    return Response.json({ subscribed: true }, { headers: privateHeaders() });
  } catch (e) {
    return apiError(e);
  }
}
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!sameOrigin(request))
    return Response.json(
      { error: "Cross-origin request rejected" },
      { status: 403 },
    );
  try {
    const { id } = await params,
      auth = session(request),
      record = await readRecord<ActiveTrip>(id, auth.owner, "trip");
    if (!record)
      return Response.json({ error: "Trip not found" }, { status: 404 });
    const value = { ...record.value };
    delete value.notification;
    await putRecord(
      {
        ...record,
        version: record.version + 1,
        updatedAt: new Date().toISOString(),
        value,
      },
      record.version,
    );
    return Response.json({ subscribed: false }, { headers: privateHeaders() });
  } catch (e) {
    return apiError(e);
  }
}
