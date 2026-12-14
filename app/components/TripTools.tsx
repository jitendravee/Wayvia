"use client";
import { useState } from "react";
import { Bell, Download } from "lucide-react";
import type { ActiveTrip } from "@/lib/trips/types";
import type { Stored } from "@/lib/platform/store";
export default function TripTools({ record }: { record: Stored<ActiveTrip> }) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function notifications() {
    setBusy(true);
    setMessage("");
    try {
      if (
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      )
        throw new Error("Push notifications are unavailable in this browser.");
      if (record.value.notification) {
        const r = await fetch(`/api/v1/trips/${record.id}/notifications`, {
          method: "DELETE",
        });
        if (!r.ok) throw new Error("Could not disable notifications");
        setMessage("Trip notifications disabled.");
        return;
      }
      const config = await fetch(
        `/api/v1/trips/${record.id}/notifications`,
      ).then((r) => r.json());
      if (!config.enabled)
        throw new Error(
          "Trip notifications are not configured on this server yet.",
        );
      if ((await Notification.requestPermission()) !== "granted")
        throw new Error(
          "Notifications were not enabled. You can keep using guidance here.",
        );
      const registration =
        await navigator.serviceWorker.register("/wayvaya-sw.js");
      await navigator.serviceWorker.ready;
      const decoded = atob(
        config.publicKey.replaceAll("-", "+").replaceAll("_", "/"),
      );
      const key = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
      const subscription =
        (await registration.pushManager.getSubscription()) ||
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        }));
      const r = await fetch(`/api/v1/trips/${record.id}/notifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!r.ok)
        throw new Error(
          (await r.json()).error || "Could not enable notifications",
        );
      setMessage(
        "Notifications enabled for verified trip updates. Background location is not required.",
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Notifications unavailable");
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const j = record.value.revisions.at(-1)!.journey;
    const lines = [
      "Wayvaya saved itinerary",
      `${record.value.input.from} → ${record.value.input.to}`,
      `Travel date: ${record.value.input.date}`,
      "Saved schedule only; live information will not update in this file.",
      ...j.legs.map(
        (l, i) =>
          `${i + 1}. ${l.trainName} (${l.trainNo}): ${l.boardingStation || l.from} ${l.departure} → ${l.deboardingStation || l.to} ${l.arrival}`,
      ),
      ...(j.doorPlan?.connections.flatMap((c) => [
        `${c.kind}: ${c.from} → ${c.to}`,
        c.message,
        ...(c.routes[0]?.steps.map(
          (s) =>
            `${s.mode}${s.line ? ` ${s.line}` : ""}: ${s.from} → ${s.to} (${s.departure} to ${s.arrival})`,
        ) || []),
      ]) || []),
      j.doorPlan?.notice || "Local access needs confirmation.",
    ];
    const blob = new Blob([lines.join("\n")], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "wayvaya-itinerary.txt";
    a.click();
    URL.revokeObjectURL(url);
    setMessage(
      "Itinerary downloaded for offline reference. Check changes online before travelling.",
    );
  }
  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      <div className="flex flex-wrap gap-2">
        <button
          disabled={busy}
          type="button"
          onClick={() => void notifications()}
          className="wayvaya-button-secondary"
        >
          <Bell size={13} />
          {record.value.notification
            ? "Disable trip notifications"
            : "Enable trip notifications"}
        </button>
        <button
          type="button"
          onClick={download}
          className="wayvaya-button-secondary"
        >
          <Download size={13} />
          Download itinerary
        </button>
      </div>
      {message && (
        <p role="status" className="mt-2 text-xs leading-5 text-slate-600">
          {message}
        </p>
      )}
    </div>
  );
}
