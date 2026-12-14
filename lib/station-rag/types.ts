export interface GuideEntity {
  id: string;
  name: string;
  aliases: string[];
}

export interface GuideSource {
  id: string;
  title: string;
  url: string;
  publisher: string;
  file: string;
  kind: "pdf" | "html";
  historical: boolean;
  note: string;
  sections: { entityIds: string[]; page?: number; start: string; end: string }[];
}

export interface GuideChunk {
  id: string;
  sourceId: string;
  entityIds: string[];
  page?: number;
  text: string;
  embedding?: number[];
}

export interface GuideIndex {
  version: 1;
  builtAt: string;
  embeddingModel?: string;
  sources: (GuideSource & { sha256: string; retrievedAt: string })[];
  entities: GuideEntity[];
  chunks: GuideChunk[];
}

export interface GuideEvidence {
  id: string;
  text: string;
  title: string;
  publisher: string;
  url: string;
  page?: number;
  historical: boolean;
  note: string;
  retrievedAt: string;
}

export interface GuideAnswer {
  status: "evidence" | "unknown" | "live_required";
  mode: "local-model" | "source-excerpts";
  retrieval: "hybrid" | "keyword";
  message: string;
  evidence: GuideEvidence[];
  notice?: string;
}
