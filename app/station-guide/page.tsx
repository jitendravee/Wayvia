import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Station guide · Local pilot", robots: { index: false, follow: false } };

export default function StationGuidePage() {
  redirect("/journey-planner");
}
