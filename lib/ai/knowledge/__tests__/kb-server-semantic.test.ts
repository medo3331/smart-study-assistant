import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const h = vi.hoisted(() => ({
  embedTexts: vi.fn(),
  embeddingsEnabled: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("../../ingest/embeddings", () => ({
  embedTexts: h.embedTexts,
  embeddingsEnabled: h.embeddingsEnabled,
}));

import { retrieveApprovedKnowledgeBlock } from "../kb-server";

const row = {
  id: "kb-1",
  topic_key: "photosynthesis",
  subject: "biology",
  domain: "biology",
  content: "Photosynthesis converts light into chemical energy.",
  status: "approved",
  visibility: "public",
  version: 1,
  language: "en",
  published_at: null,
  primary_source: null,
};

function service() {
  return { rpc: h.rpc, from: h.from } as unknown as SupabaseClient;
}

describe("retrieveApprovedKnowledgeBlock — semantic retrieval", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.embeddingsEnabled.mockReturnValue(true);
    h.embedTexts.mockResolvedValue({ vectors: [[0.1, 0.2]], model: "test" });
  });

  it("uses match_knowledge_items for an approved public semantic hit", async () => {
    h.rpc.mockResolvedValue({ data: [row], error: null });

    const block = await retrieveApprovedKnowledgeBlock({
      domain: "biology",
      query: "photosynthesis",
      service: service(),
    });

    expect(h.rpc).toHaveBeenCalledWith("match_knowledge_items", {
      query_embedding: [0.1, 0.2],
      match_count: 5,
      filter_domain: "biology",
      filter_subject: null,
    });
    expect(h.from).not.toHaveBeenCalled();
    expect(block?.content).toContain("Photosynthesis");
  });

  it("falls back to keyword retrieval when semantic RPC fails", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "rpc down" } });
    const limit = vi.fn().mockResolvedValue({ data: [row], error: null });
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit,
    };
    h.from.mockReturnValue(builder);

    const block = await retrieveApprovedKnowledgeBlock({
      domain: "biology",
      query: "photosynthesis",
      service: service(),
    });

    expect(h.from).toHaveBeenCalledWith("knowledge_items");
    expect(limit).toHaveBeenCalledWith(5);
    expect(block?.content).toContain("Photosynthesis");
  });

  it("falls back to keyword retrieval when semantic rows fail the final safety gate", async () => {
    h.rpc.mockResolvedValue({
      data: [
        { ...row, id: "private-row", visibility: "private" },
        { ...row, id: "other-domain", domain: "chemistry" },
      ],
      error: null,
    });
    const limit = vi.fn().mockResolvedValue({ data: [row], error: null });
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit,
    };
    h.from.mockReturnValue(builder);

    const block = await retrieveApprovedKnowledgeBlock({
      domain: "biology",
      query: "photosynthesis",
      service: service(),
    });

    expect(h.from).toHaveBeenCalledWith("knowledge_items");
    expect(block?.content).toContain("Photosynthesis");
    expect(block?.content).not.toContain("private-row");
  });
});
