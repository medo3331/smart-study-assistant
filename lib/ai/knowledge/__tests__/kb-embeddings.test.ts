import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const h = vi.hoisted(() => ({
  embedTexts: vi.fn(),
  embeddingsEnabled: vi.fn(),
}));

vi.mock("../../ingest/embeddings", () => ({
  EMBED_DIMS: 1536,
  embedTexts: h.embedTexts,
  embeddingsEnabled: h.embeddingsEnabled,
}));

import { ensureKnowledgeItemEmbedding } from "../kb-embeddings";

const vector = Array.from({ length: 1536 }, () => 0.1);

function approvedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "item-1",
    content: "A reviewed educational explanation.",
    status: "approved",
    visibility: "public",
    embedding: null,
    version: 2,
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function fakeService(
  row: Record<string, unknown> | null,
  updateResult: { data: unknown; error: unknown } = { data: { id: "item-1" }, error: null },
) {
  const calls = {
    readFilters: [] as Array<{ column: string; value: unknown }>,
    updateFilters: [] as Array<{ column: string; value: unknown }>,
    updates: [] as Record<string, unknown>[],
  };

  const readQuery = {
    eq: (column: string, value: unknown) => {
      calls.readFilters.push({ column, value });
      return readQuery;
    },
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const updateQuery = {
    eq: (column: string, value: unknown) => {
      calls.updateFilters.push({ column, value });
      return updateQuery;
    },
    select: () => ({
      maybeSingle: async () => updateResult,
    }),
  };

  const service = {
    from: vi.fn(() => ({
      select: () => readQuery,
      update: (value: Record<string, unknown>) => {
        calls.updates.push(value);
        return updateQuery;
      },
    })),
  } as unknown as SupabaseClient;

  return { service, calls };
}

describe("approved public knowledge embeddings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.embeddingsEnabled.mockReturnValue(true);
    h.embedTexts.mockResolvedValue({ vectors: [vector], model: "test" });
  });

  it("embeds only approved + public rows and guards the update against stale writes", async () => {
    const { service, calls } = fakeService(approvedRow());

    const result = await ensureKnowledgeItemEmbedding(service, "item-1");

    expect(result).toEqual({ ok: true, id: "item-1", action: "embedded" });
    expect(calls.readFilters).toContainEqual({ column: "status", value: "approved" });
    expect(calls.readFilters).toContainEqual({ column: "visibility", value: "public" });
    expect(calls.updates[0]).toEqual({ embedding: vector });
    expect(calls.updateFilters).toContainEqual({ column: "version", value: 2 });
    expect(calls.updateFilters).toContainEqual({ column: "updated_at", value: "2026-01-01T00:00:00.000Z" });
    expect(calls.updateFilters).toContainEqual({ column: "status", value: "approved" });
    expect(calls.updateFilters).toContainEqual({ column: "visibility", value: "public" });
  });

  it("rejects a private/draft row even if a client-like mock returns it", async () => {
    const { service } = fakeService(approvedRow({ status: "draft", visibility: "private" }));

    const result = await ensureKnowledgeItemEmbedding(service, "item-1");

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("not_retrievable");
    expect(h.embedTexts).not.toHaveBeenCalled();
  });

  it("skips an existing embedding unless force is requested", async () => {
    const { service, calls } = fakeService(approvedRow({ embedding: [0.2] }));

    const skipped = await ensureKnowledgeItemEmbedding(service, "item-1");
    expect(skipped).toEqual({ ok: true, id: "item-1", action: "skipped", reason: "already_embedded" });
    expect(h.embedTexts).not.toHaveBeenCalled();

    h.embedTexts.mockClear();
    const forced = await ensureKnowledgeItemEmbedding(service, "item-1", { force: true });
    expect(forced.ok).toBe(true);
    expect(h.embedTexts).toHaveBeenCalledTimes(1);
    expect(calls.updates).toHaveLength(1);
  });

  it("returns a safe failure when the provider fails or returns an invalid vector", async () => {
    const { service, calls } = fakeService(approvedRow());
    h.embedTexts.mockResolvedValueOnce(null);

    const failed = await ensureKnowledgeItemEmbedding(service, "item-1");
    expect(failed.ok).toBe(false);
    expect(failed.ok === false && failed.reason).toBe("embedding_failed");

    h.embedTexts.mockResolvedValueOnce({ vectors: [[0.1, 0.2]], model: "test" });
    const invalid = await ensureKnowledgeItemEmbedding(service, "item-1");
    expect(invalid.ok).toBe(false);
    expect(invalid.ok === false && invalid.reason).toBe("embedding_failed");
    expect(calls.updates).toHaveLength(0);
  });

  it("does not save a vector if the row changed or was privatized in flight", async () => {
    const { service } = fakeService(approvedRow(), { data: null, error: null });

    const result = await ensureKnowledgeItemEmbedding(service, "item-1");

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("not_retrievable");
  });

  it("keeps keyword retrieval usable when embeddings are disabled", async () => {
    const { service } = fakeService(approvedRow());
    h.embeddingsEnabled.mockReturnValue(false);

    const result = await ensureKnowledgeItemEmbedding(service, "item-1");

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe("embeddings_disabled");
    expect(h.embedTexts).not.toHaveBeenCalled();
  });
});
