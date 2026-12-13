import type { Metadata } from "next";
import { readIndex } from "@/lib/station-rag/service";
import StationGuideClient from "./StationGuideClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Station guide · Local pilot", robots: { index: false, follow: false } };

export default async function StationGuidePage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  const index = await readIndex().catch(() => null);
  if (!index) {
    return <main className="mx-auto max-w-3xl px-6 py-32"><h1 className="text-3xl font-semibold">Station guide needs an index</h1><p className="mt-4">Run <code>npm run rag:ingest</code> locally, then reload this page.</p></main>;
  }
  const { entity } = await searchParams;
  const initialEntityId = index.entities.find((item) => item.id === entity)?.id || index.entities[0]?.id || "";
  return <StationGuideClient initialEntityId={initialEntityId} entities={index.entities} sourceCount={index.sources.length} passageCount={index.chunks.length} semantic={!!index.embeddingModel} modelConfigured={!!process.env.RAG_CHAT_MODEL} />;
}
