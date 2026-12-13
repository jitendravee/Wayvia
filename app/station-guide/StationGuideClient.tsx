"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookOpen, ArrowUpRight, MapPin, Search, TrainFront } from "lucide-react";
import type { GuideAnswer, GuideEntity } from "@/lib/station-rag/types";
import type { RunningStatusResult } from "@/lib/erail/runningStatus";

const EXAMPLES = ["Which accessible entrances and lifts are documented?", "How can I reach Terminal 3 by metro?", "Which platform is my train on today?"];
const field = "w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600";

function TrainStatus() {
  const [train, setTrain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RunningStatusResult | null>(null);
  const [fetchedAt, setFetchedAt] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function check() {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    const timer = setTimeout(() => next.abort(), 25_000);
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch(`/api/erail/runningStatus?trainNo=${encodeURIComponent(train)}`, { cache: "no-store", signal: next.signal });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || data.error || "Provider returned no train status.");
      setResult(data); setFetchedAt(new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));
    } catch (e) { setError(e instanceof Error && e.name === "AbortError" ? "Status request timed out. Try again." : e instanceof Error ? e.message : "Status unavailable."); }
    finally { clearTimeout(timer); setBusy(false); }
  }

  return <section className="rounded-2xl border border-slate-200 bg-white p-6">
    <div className="flex items-center gap-2"><TrainFront size={20} /><h2 className="text-xl font-semibold">Check a train separately</h2></div>
    <p className="mt-3 text-sm leading-6 text-slate-600">Requests your existing eRail integration when you check or refresh. Provider reports are unverified; fetch time is not the time the railway observed the event. Live metro and bus feeds are not connected.</p>
    <form className="mt-4 flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); void check(); }}>
      <div className="min-w-40 flex-1"><label className="mb-1 block text-sm font-medium" htmlFor="train-number">Train number</label><input id="train-number" className={field} inputMode="numeric" pattern="[0-9]{4,5}" maxLength={5} required value={train} onChange={(e) => { setTrain(e.target.value); setResult(null); setError(""); }} placeholder="e.g. 12951" disabled={busy} /></div>
      <button disabled={busy} className="self-end rounded-xl bg-slate-900 px-5 py-3 font-medium text-white disabled:opacity-50">{busy ? "Checking…" : "Check / refresh"}</button>
    </form>
    <div aria-live="polite">
      {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      {result && <div className="mt-5 rounded-xl bg-slate-50 p-4 text-sm leading-6">
        <p className="font-semibold">{result.trainNo} · {result.trainName}</p>
        <p>Provider run date: {result.runDate || "not supplied"}</p>
        <p>Source update time: {result.summary?.lastUpdated || "not supplied — freshness unknown"}</p>
        <p>Fetched at {fetchedAt} IST</p>
        <p className="mt-2">{result.summary?.statusMessage || result.position?.raw || "No position message supplied."}</p>
        <p className="mt-2 text-amber-800">Confirm the run date, station, and platform on railway displays. This pilot does not use this report to issue platform directions or replan a missed connection.</p>
        <Link href={`/running-status/${result.trainNo}`} className="mt-2 inline-block underline">Open full provider report</Link>
      </div>}
    </div>
  </section>;
}

export default function StationGuideClient({ initialEntityId, entities, sourceCount, passageCount, semantic, modelConfigured }: { initialEntityId: string; entities: GuideEntity[]; sourceCount: number; passageCount: number; semantic: boolean; modelConfigured: boolean }) {
  const [entityId, setEntityId] = useState(initialEntityId);
  const [question, setQuestion] = useState(EXAMPLES[0]);
  const [answer, setAnswer] = useState<GuideAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function ask() {
    controller.current?.abort();
    const next = new AbortController(); controller.current = next;
    setBusy(true); setError(""); setAnswer(null);
    try {
      const response = await fetch("/api/station-guide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entityId, question }), signal: next.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Guide unavailable");
      setAnswer(data);
    } catch (e) { if (e instanceof Error && e.name !== "AbortError") setError(e.message); }
    finally { setBusy(false); }
  }

  return <main className="min-h-screen bg-[#f6f8f7] px-5 pb-20 pt-28 text-slate-900 md:pt-36">
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 text-sm"><Link href="/journey-planner" className="text-slate-600 hover:underline">← Journey planner</Link><span className="rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-teal-800">Delhi · Local knowledge pilot</span></div>
      <div className="max-w-3xl"><p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-widest text-teal-700"><BookOpen size={17} /> Know your next step</p><h1 className="mt-4 text-4xl font-semibold tracking-tight md:text-6xl">A little more certainty<br />at the interchange.</h1><p className="mt-5 max-w-2xl text-lg leading-8 text-slate-600">Ask about metro connections, accessible entrances, and lifts. Read the evidence behind each result, right down to the PDF page.</p></div>
      <div className="mt-6 flex flex-wrap gap-2 text-xs text-slate-600">{[`${sourceCount} source documents`, `${passageCount} indexed passages`, semantic ? "Semantic + keyword index" : "Keyword retrieval", modelConfigured ? "Local model configured" : "Source excerpts · no model configured"].map((label) => <span key={label} className="rounded-full border border-slate-200 bg-white px-3 py-2">{label}</span>)}</div>
      <div className="mt-9 grid items-start gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="flex items-center gap-2 text-xl font-semibold"><MapPin size={20} /> Ask the station guide</h2>
            <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
              <div><label htmlFor="guide-station" className="mb-2 block text-sm font-medium">Station or interchange</label><select id="guide-station" className={field} value={entityId} disabled={busy} onChange={(e) => { setEntityId(e.target.value); setAnswer(null); }}>{entities.map((entity) => <option value={entity.id} key={entity.id}>{entity.name}</option>)}</select></div>
              <div><label htmlFor="guide-question" className="mb-2 block text-sm font-medium">What would help you?</label><textarea id="guide-question" className={`${field} min-h-28 resize-y`} value={question} maxLength={500} required disabled={busy} onChange={(e) => { setQuestion(e.target.value); setAnswer(null); }} /></div>
              <button className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-800 px-5 py-3 font-semibold text-white hover:bg-teal-900 disabled:opacity-50" disabled={busy || !question.trim()}><Search size={17} />{busy ? "Finding source evidence…" : "Find guidance"}</button>
            </form>
            <div className="mt-4 flex flex-wrap gap-2">{EXAMPLES.map((example) => <button disabled={busy} key={example} onClick={() => { setQuestion(example); setAnswer(null); }} className="rounded-lg border border-slate-200 px-3 py-2 text-left text-xs text-slate-600 hover:border-teal-500">{example}</button>)}</div>
          </section>
          <div aria-live="polite" aria-busy={busy}>
            {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
            {answer && <section className="space-y-4">
              <div className={`rounded-xl border p-5 ${answer.status === "evidence" ? "border-teal-200 bg-teal-50" : "border-amber-200 bg-amber-50"}`}><h2 className="font-semibold">{answer.status === "evidence" ? "Published guidance found" : answer.status === "live_required" ? "This needs an operational feed" : "Not covered by these documents"}</h2><p className="mt-2 text-sm leading-6">{answer.message}</p><p className="mt-3 text-xs">{answer.mode === "local-model" ? "Evidence selected by local model" : "Direct source excerpts"} · {answer.retrieval === "hybrid" ? "Semantic + keyword retrieval" : "Keyword retrieval"}</p>{answer.notice && <p className="mt-2 text-xs text-amber-800">{answer.notice}</p>}</div>
              {answer.evidence.map((evidence) => <article key={evidence.id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2 py-1 ${evidence.historical ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}>{evidence.historical ? "Historical reference · reconfirm" : "Published information · not live"}</span>{evidence.page && <span>PDF page {evidence.page}</span>}</div><blockquote className="mt-4 whitespace-pre-line border-l-2 border-teal-600 pl-4 text-sm leading-7">{evidence.text}</blockquote><a className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-teal-800 underline" href={evidence.url} target="_blank" rel="noreferrer">{evidence.title}<ArrowUpRight size={14} /></a><p className="mt-2 text-xs text-slate-500">{evidence.publisher} · Retrieved {new Date(evidence.retrievedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</p><p className="mt-3 text-xs leading-5 text-slate-600">{evidence.note}</p></article>)}
            </section>}
          </div>
        </div>
        <aside className="space-y-6"><section className="rounded-2xl bg-slate-900 p-6 text-white"><p className="text-xs font-semibold uppercase tracking-widest text-teal-300">Before you travel</p><h2 className="mt-3 text-2xl font-semibold">Knowledge and live status have different jobs.</h2><p className="mt-4 text-sm leading-7 text-slate-300">The guide reads a local document index. It cannot confirm that a gate is open, a lift is working, or a train is using a particular platform.</p><p className="mt-3 text-sm leading-7 text-slate-300">Home-to-station routing, turn-by-turn indoor paths, booking, and automatic missed-connection recovery are outside this pilot.</p></section><TrainStatus /></aside>
      </div>
    </div>
  </main>;
}
