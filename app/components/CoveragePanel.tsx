"use client";
import { useQuery } from "@tanstack/react-query";
import { Database, ArrowUpRight, Radio } from "lucide-react";
type Feed = {
  id: string;
  region: string;
  status: string;
  publisher: string;
  accuracy: string;
  url: string;
  license: string;
  licenseUrl: string;
  validUntil?: string;
  retrievedAt?: string;
  counts?: { stops: number; trips: number };
};
export default function CoveragePanel() {
  const query = useQuery<{ sources: Feed[] }>({
    queryKey: ["coverage"],
    queryFn: async () => {
      const r = await fetch("/api/v1/coverage");
      if (!r.ok) throw new Error("Coverage unavailable");
      return r.json();
    },
    staleTime: 60000,
  });
  const sources = query.data?.sources || [],
    ready = sources.filter(
      (s) => s.status === "ready" || s.status === "previous-version",
    );
  return (
    <details className="wayvaya-coverage">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          <Database size={15} className="text-violet" />
          {query.isPending
            ? "Checking regional coverage…"
            : `${ready.length} regional feeds · ${ready.reduce((n, s) => n + (s.counts?.stops || 0), 0).toLocaleString("en-IN")} stops indexed`}
        </span>
        <span className="text-xs text-violet">
          View data coverage & sources
        </span>
      </summary>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {sources.map((s) => (
          <article
            key={s.id}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">{s.region}</h3>
              <span
                className={`rounded-full px-2 py-1 text-[10px] font-semibold ${s.status === "ready" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}
              >
                {s.status.replaceAll("-", " ")}
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              {s.publisher}
            </p>
            <p className="mt-2 text-xs text-slate-600">
              {s.counts
                ? `${s.counts.stops.toLocaleString("en-IN")} stops · ${s.counts.trips.toLocaleString("en-IN")} scheduled trips`
                : "No active timetable"}
            </p>
            <p className="mt-1 text-[11px] text-slate-600">
              {s.accuracy.replaceAll("-", " ")}
              {s.retrievedAt
                ? ` · downloaded ${new Date(s.retrievedAt).toLocaleDateString("en-IN")}`
                : ""}
            </p>
            <div className="mt-3 flex gap-4 text-xs text-violet">
              <a
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline"
              >
                Source <ArrowUpRight size={12} />
              </a>
              <a
                href={s.licenseUrl}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                {s.license}
              </a>
            </div>
          </article>
        ))}
      </div>
      <p className="mt-4 flex items-center gap-2 text-xs leading-5 text-slate-600">
        <Radio size={14} />
        Regional feeds supply schedules. Live predictions and precise indoor
        navigation depend on separately verified operator data.
      </p>
      {query.isError && (
        <p role="alert" className="mt-3 text-xs text-amber-900">
          Coverage could not be checked. Try again shortly.
        </p>
      )}
    </details>
  );
}
