import webpush from "web-push";
import type { ActiveTrip } from "./types";
export function notificationsConfigured() {
  return !!(
    process.env.VAPID_PUBLIC_KEY &&
    process.env.VAPID_PRIVATE_KEY &&
    process.env.VAPID_SUBJECT
  );
}
export async function notifyTrip(trip: ActiveTrip, message: string) {
  if (!trip.notification || !notificationsConfigured()) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT!,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  await webpush.sendNotification(
    trip.notification,
    JSON.stringify({
      title: "Wayvaya journey update",
      body: message,
      url: "/journey-planner",
    }),
    { TTL: 600 },
  );
}
