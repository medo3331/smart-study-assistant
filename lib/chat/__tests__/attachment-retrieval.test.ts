/**
 * 🔎 اختبارات Phase 0.5d — استرجاع أجزاء مرفقات المحادثة
 *   · formatAttachmentRetrievalBlock: تنسيق + سقف + فراغ.
 *   · buildAttachmentRetrievalBlock (حقن deps): عزل حاسم — hit خارج مستندات
 *     المحادثة مرفوض حتى لو الاسم مطابق؛ مرفقات failed/processing تُستبعد؛
 *     fail-open عند فشل الاسترجاع.
 *   · composePromptWithContext: كتلة الاسترجاع بعد كتلة المرفق المضمّن.
 */

import { describe, it, expect } from "vitest";

import {
  formatAttachmentRetrievalBlock,
  buildAttachmentRetrievalBlock,
  ATTACHMENT_RETRIEVAL_MAX_CHARS,
  type AttachmentRetrievalDeps,
} from "../attachment-retrieval";
import { composePromptWithContext } from "@/lib/unified-ai/unified-ai";
import type { RetrievalHit } from "@/lib/ai/ingest/retrieval";
import type { SupabaseClient } from "@supabase/supabase-js";

function hit(overrides: Partial<RetrievalHit> = {}): RetrievalHit {
  return {
    id: "kb-1",
    documentId: "doc-1",
    sourceName: "Cryptography_Sheet.pdf",
    sourcePage: "12",
    unitIndex: 3,
    subject: "أمن",
    snippet: "تشفير المفتاح المتماثل يستخدم مفتاحًا واحدًا للتشفير وفك التشفير.",
    score: 0.9,
    via: "keyword",
    ...overrides,
  };
}

const NO_DEPS: AttachmentRetrievalDeps = {
  listAttachments: async () => [],
  search: async () => [],
};

describe("formatAttachmentRetrievalBlock", () => {
  it("سطر لكل hit بالاسم والصفحة، وفراغ بدون hits", () => {
    const block = formatAttachmentRetrievalBlock([hit()], (id) => (id === "doc-1" ? "كريبتو.pdf" : ""));
    expect(block).toContain("كريبتو.pdf");
    expect(block).toContain("صفحة 12");
    expect(block).toContain("تشفير المفتاح المتماثل");
    expect(formatAttachmentRetrievalBlock([], () => "x")).toBe("");
  });

  it("اسم بديل من sourceName لو الاسم المحلي غايب، وسقف إجمالي مع علامة اختصار", () => {
    const block = formatAttachmentRetrievalBlock([hit({ documentId: "doc-x", sourceName: "بديل.pdf" })], () => "");
    expect(block).toContain("بديل.pdf");
    const big = formatAttachmentRetrievalBlock(
      Array.from({ length: 40 }, (_, i) => hit({ id: `k${i}`, snippet: "ح".repeat(500) })),
      () => "f.pdf",
    );
    expect(big.length).toBeLessThanOrEqual(ATTACHMENT_RETRIEVAL_MAX_CHARS + 300);
    expect(big).toContain("أجزاء إضافية متاحة في الفهرس");
  });
});

describe("buildAttachmentRetrievalBlock — العزل الحاسم", () => {
  const supabase = {} as SupabaseClient;
  const ARGS = { userId: "u1", conversationId: "c1", query: "اشرح تشفير المفتاح المتماثل" };

  function depsWith(
    attachments: Parameters<typeof Object>[0] extends never ? never : Array<Record<string, unknown>>,
    hits: RetrievalHit[],
  ): AttachmentRetrievalDeps {
    return {
      listAttachments: async () => attachments as never,
      search: async () => hits,
    };
  }

  it("hit من مستند المحادثة ⇒ مقبول", async () => {
    const deps = depsWith(
      [{ document_id: "doc-1", original_name: "كريبتو.pdf", status: "ready" }],
      [hit()],
    );
    const block = await buildAttachmentRetrievalBlock(supabase, ARGS, deps);
    expect(block).toContain("كريبتو.pdf");
  });

  it("hit من مستند محادثة أخرى (نفس الاسم) ⇒ مرفوض — العزل بالمعرف لا الاسم", async () => {
    const deps = depsWith(
      [{ document_id: "doc-1", original_name: "كريبتو.pdf", status: "ready" }],
      [hit({ documentId: "doc-other" })],
    );
    const block = await buildAttachmentRetrievalBlock(supabase, ARGS, deps);
    expect(block).toBe("");
  });

  it("مرفق failed/processing ⇒ يُستبعد من القائمة المسموحة", async () => {
    const deps = depsWith(
      [{ document_id: "doc-1", original_name: "f.pdf", status: "failed" }],
      [hit()],
    );
    const block = await buildAttachmentRetrievalBlock(supabase, ARGS, deps);
    expect(block).toBe("");
  });

  it("لا مرفقات مفهرسة ⇒ لا استدعاء بحث أصلًا", async () => {
    let searchCalls = 0;
    const deps: AttachmentRetrievalDeps = {
      listAttachments: async () => [],
      search: async () => {
        searchCalls++;
        return [hit()];
      },
    };
    const block = await buildAttachmentRetrievalBlock(supabase, ARGS, deps);
    expect(block).toBe("");
    expect(searchCalls).toBe(0);
  });

  it("فشل الاسترجاع ⇒ '' بلا استثناء (fail-open)", async () => {
    const deps: AttachmentRetrievalDeps = {
      listAttachments: async () => {
        throw new Error("db down");
      },
      search: async () => [],
    };
    const block = await buildAttachmentRetrievalBlock(supabase, ARGS, deps);
    expect(block).toBe("");
  });

  it("سؤال فاضي ⇒ '' بدون أي استعلام", async () => {
    let listCalls = 0;
    const deps: AttachmentRetrievalDeps = {
      listAttachments: async () => {
        listCalls++;
        return [];
      },
      search: async () => [],
    };
    const block = await buildAttachmentRetrievalBlock(supabase, { ...ARGS, query: "  " }, deps);
    expect(block).toBe("");
    expect(listCalls).toBe(0);
  });
});

describe("composePromptWithContext مع كتلة الاسترجاع", () => {
  it("الكتلة تُلحق بعد كتلة المرفق، وغيابها لا يغيّر شيئًا", () => {
    const base = { baseSystem: "SYS", prompt: "سؤال", lesson: null, extractedText: "", lang: "ar" as const };
    const withRetrieval = composePromptWithContext({
      ...base,
      attachmentRetrievalBlock: "كتلة-استرجاع-اختبار",
    });
    expect(withRetrieval.system).toContain("كتلة-استرجاع-اختبار");
    const without = composePromptWithContext({ ...base });
    expect(without.system).toBe("SYS");
  });

  it("ترتيب الكتل: الدرس ← المرفق ← الاسترجاع", () => {
    const composed = composePromptWithContext({
      baseSystem: "SYS",
      prompt: "س",
      lesson: { title: "درس" },
      extractedText: "نص المرفق",
      attachmentRetrievalBlock: "كتلة-استرجاع",
      lang: "ar",
    });
    const lessonIdx = composed.system.indexOf("درس");
    const attachIdx = composed.system.indexOf("نص المرفق");
    const retrievalIdx = composed.system.indexOf("كتلة-استرجاع");
    expect(lessonIdx).toBeGreaterThan(-1);
    expect(attachIdx).toBeGreaterThan(lessonIdx);
    expect(retrievalIdx).toBeGreaterThan(attachIdx);
  });
});
