"use client";
import { MapPinned, Check, LoaderCircle, ArrowRight } from "lucide-react";
import { getStationCityName } from "@/lib/geo";
export interface ProgressStep {
  id: string;
  title: string;
  defaultDetail: string;
}
const steps: ProgressStep[] = [
  {
    id: "routes",
    title: "Discover routes",
    defaultDetail: "Finding direct services, transfers and ticket splits.",
  },
  {
    id: "seats",
    title: "Check every seat",
    defaultDetail:
      "Looking up each dated ticket in your selected class and quota.",
  },
  {
    id: "fares",
    title: "Compare fares",
    defaultDetail: "Checking available prices within the provider time limit.",
  },
  {
    id: "connections",
    title: "Bring it together",
    defaultDetail: "Checking local access and putting available seats first.",
  },
];
export default function SearchProgressLoader({
  from,
  to,
  currentStep = 0,
  liveDetail,
}: {
  from: string;
  to: string;
  currentStep?: number;
  liveDetail?: string;
  hubs?: string[];
}) {
  const active = Math.max(0, Math.min(3, currentStep - 1));
  return (
    <section className="wv-search-loading" aria-label="Search progress">
      <div className="wv-loading-status" role="status" aria-live="polite">
        <LoaderCircle size={18} className="animate-spin" />
        <div>
          <h2>Finding your next connection</h2>
          <p>
            {getStationCityName(from)} <ArrowRight size={12} />{" "}
            {getStationCityName(to)} ·{" "}
            {liveDetail || steps[active].defaultDetail}
          </p>
        </div>
      </div>
      <ol className="wv-loading-stages">
        {steps.map((step, i) => (
          <li
            key={step.id}
            className={
              i === active ? "is-current" : i < active ? "is-done" : ""
            }
          >
            {i < active ? <Check size={13} /> : <span>{i + 1}</span>}
            {step.title}
          </li>
        ))}
      </ol>
      <div className="wv-loading-workspace" aria-hidden="true">
        <div className="wv-loading-options">
          {[0, 1].map((i) => (
            <div className="wv-skeleton-card" key={i}>
              <i />
              <div>
                <b />
                <b />
              </div>
              <span />
              <span />
            </div>
          ))}
        </div>
        <div className="wv-loading-map">
          <MapPinned size={32} />
          <strong>Your journey, on the map</strong>
          <span>
            Route details will appear as soon as the search completes.
          </span>
        </div>
      </div>
    </section>
  );
}
