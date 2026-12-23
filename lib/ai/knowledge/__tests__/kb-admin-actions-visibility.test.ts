import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { approveKnowledgeItem } from "../kb-admin-actions";

describe("approveKnowledgeItem — visibility lifecycle", () => {
  it("snapshots a private draft and publishes it only through admin approval", async () => {
    const row = {
      id: "kb-1",
      topic_key: "topic",
      content: "draft content",
      status: "draft",
      visibility: "private",
      version: 1,
    };
    const maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null });
    const select = vi.fn().mockReturnValue({ eq: () => ({ maybeSingle }) });
    const insert = vi.fn().mockResolvedValue({ error: null });
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn().mockReturnValue({ eq });
    const from = vi.fn((table: string) => {
      if (table === "knowledge_items") return { select, update };
      if (table === "knowledge_verifications") return { insert };
      if (table === "knowledge_item_versions") return { upsert };
      throw new Error(`unexpected table: ${table}`);
    });
    const service = { from } as unknown as SupabaseClient;

    const result = await approveKnowledgeItem(service, row.id, "reviewer-1");

    expect(result).toEqual({ ok: true, id: row.id, status: "approved" });
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: "private", status: "draft" }),
      { onConflict: "item_id,version", ignoreDuplicates: true },
    );
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      status: "approved",
      visibility: "public",
      reviewed_by: "reviewer-1",
    }));
  });
});
