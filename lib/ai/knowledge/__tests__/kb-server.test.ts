// Phase 5 (دمج) — اختبارات retrieveApprovedKnowledgeBlock (kb-server.ts).
// عميل خدمة mock بالكامل — بلا قاعدة حقيقية (نفس نمط اختبارات kb-retrieval).
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { retrieveApprovedKnowledgeBlock } from "@/lib/ai/knowledge/kb-server";
import { KNOWLEDGE_BLOCK_LABEL, MAX_KB_ITEMS_PER_BLOCK } from "@/lib/ai/knowledge/kb-types";

/* ───────────────────────── stub ───────────────────────── */

interface QueryState {
  table: string | null;
  columns: string | null;
  where: Record<string, string>;
  order: { column: string; ascending: boolean } | null;
  limit: number | null;
}

function makeService(rows: Array<Record<string, unknown>> | null, error: { message: string } | null = null) {
  const state: QueryState = { table: null, columns: null, where: {}, order: null, limit: null };
  const builder = {
    select: (columns: string) => {
      state.columns = columns;
      return builder;
    },
    eq: (col: string, val: string) => {
      state.where[col] = val;
      return builder;
    },
    order: (col: string, opts: { ascending: boolean }) => {
      state.order = { column: col, ascending: opts.ascending };
      return builder;
    },
    limit: (n: number) => {
      state.limit = n;
      return Promise.resolve({ data: rows, error });
    },
  };
  const client = {
    from: (t: string) => {
      state.table = t;
      return builder;
    },
  };
  return { service: client as unknown as SupabaseClient, state };
}

function approvedRow(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: "kb-1",
    topic_key: "البناء-الضوئي",
    subject: "أحياء",
    domain: "biology",
    content: "البناء الضوئي عملية تحويل ضوء الشكل إلى طاقة كيميائية.",
    status: "approved",
    visibility: "public",
    version: 2,
    language: "ar",
    published_at: "2026-01-01T00:00:00.000Z",
    primary_source: { kind: "document", title: "مذكرة الوحدة", url: null },
    ...over,
  };
}

/* ───────────────────────── الاختبارات ───────────────────────── */

describe("retrieveApprovedKnowledgeBlock — البوابة والاستعلام", () => {
  it("مجال موجود وعناصر معتمدة ⇒ كتلة بالتسمية الرسمية والمحتوى والإسناد", async () => {
    const { service, state } = makeService([approvedRow()]);
    const block = await retrieveApprovedKnowledgeBlock({ domain: "biology", service });

    expect(block).not.toBeNull();
    expect(block!.label).toBe(KNOWLEDGE_BLOCK_LABEL);
    expect(block!.content).toContain("البناء الضوئي");
    expect(block!.content).toContain("مذكرة الوحدة");
    // approved داخل الاستعلام نفسه + فلترة المجال + ترتيب بالأحدث + حد 5
    expect(state.table).toBe("knowledge_items");
    expect(state.where.status).toBe("approved");
    expect(state.where.visibility).toBe("public");
    expect(state.where.domain).toBe("biology");
    expect(state.order).toEqual({ column: "published_at", ascending: false });
    expect(state.limit).toBe(MAX_KB_ITEMS_PER_BLOCK);
  });

  it("لا مجال (فراغ) ⇒ null بلا أي استدعاء (لا مجال ⇒ لا استدعاء إطلاقًا)", async () => {
    const { service, state } = makeService([approvedRow()]);
    const block = await retrieveApprovedKnowledgeBlock({ domain: "   ", service });
    expect(block).toBeNull();
    expect(state.table).toBeNull();
  });

  it("الحد يُثبَّت عند 5 مهما زاد المطلوب (سقف server-side)", async () => {
    const { service, state } = makeService([approvedRow()]);
    await retrieveApprovedKnowledgeBlock({ domain: "biology", limit: 50, service });
    expect(state.limit).toBe(MAX_KB_ITEMS_PER_BLOCK);
    await retrieveApprovedKnowledgeBlock({ domain: "biology", limit: 0, service });
    expect(state.limit).toBe(1);
  });
});

describe("retrieveApprovedKnowledgeBlock — approved فقط (دفاع عميق)", () => {
  it("صفوف غير معتمدة تُفلتر داخل buildKnowledgePromptBlock ⇒ null", async () => {
    const { service } = makeService([
      approvedRow({ id: "kb-draft", status: "draft" }),
      approvedRow({ id: "kb-rejected", status: "rejected" }),
      approvedRow({ id: "kb-empty", content: "   " }),
    ]);
    const block = await retrieveApprovedKnowledgeBlock({ domain: "biology", service });
    expect(block).toBeNull();
  });

  it("خلط معتمد وغير معتمد ⇒ المعتمد فقط داخل الكتلة", async () => {
    const { service } = makeService([
      approvedRow({ id: "kb-ok", content: "معرفة معتمدة صحيحة." }),
      approvedRow({ id: "kb-bad", status: "verified", content: "مسودة غير معتمدة يجب ألا تظهر." }),
    ]);
    const block = await retrieveApprovedKnowledgeBlock({ domain: "biology", service });
    expect(block).not.toBeNull();
    expect(block!.content).toContain("معرفة معتمدة صحيحة");
    expect(block!.content).not.toContain("مسودة غير معتمدة");
  });
});

describe("retrieveApprovedKnowledgeBlock — لا نتائج/أخطاء ⇒ null (non-blocking)", () => {
  it("لا نتائج ⇒ null", async () => {
    const { service } = makeService([]);
    expect(await retrieveApprovedKnowledgeBlock({ domain: "biology", service })).toBeNull();
  });

  it("خطأ استعلام ⇒ null مع تحذير (لا يُلقي)", async () => {
    const { service } = makeService(null, { message: "relation does not exist" });
    await expect(retrieveApprovedKnowledgeBlock({ domain: "biology", service })).resolves.toBeNull();
  });

  it("انفجار العميل نفسه ⇒ null (try/catch شامل)", async () => {
    const boom = {
      from: () => {
        throw new Error("client exploded");
      },
    } as unknown as SupabaseClient;
    await expect(retrieveApprovedKnowledgeBlock({ domain: "biology", service: boom })).resolves.toBeNull();
  });
});
