// lib/ai/knowledge/__tests__/kb-retrieval.test.ts
// Phase 5 — بوابة approved فقط + سقوف كتلة Zone 2 (اختبار نقي بلا Supabase).

import { describe, it, expect } from "vitest";
import {
  filterApprovedItems,
  buildKnowledgePromptBlock,
  formatKnowledgeItem,
  normalizeTopicKey,
} from "../kb-retrieval";
import {
  MAX_KB_ITEMS_PER_BLOCK,
  KB_ITEM_PROMPT_MAX_CHARS,
  KB_BLOCK_MAX_CHARS,
  KNOWLEDGE_BLOCK_LABEL,
} from "../kb-types";
import type { KnowledgeItemRow } from "../kb-types";

function row(overrides: Partial<KnowledgeItemRow> = {}): KnowledgeItemRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    topicKey: "قانون-اوم",
    subject: "فيزياء",
    domain: "physics",
    content: "التيار المار في موصل يتناسب طرديًا مع فرق الجهد.",
    status: "approved",
    visibility: "public",
    version: 1,
    language: "ar",
    primarySource: { id: "22222222-2222-4222-8222-222222222222", kind: "document", refType: null, refId: null, url: null, title: "مرجع الفيزياء — الفصل الثاني" },
    publishedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("normalizeTopicKey (تطبيع عربي)", () => {
  it("يوحّد الهمزات والتاء المربوطة ويلغي التشكيل", () => {
    expect(normalizeTopicKey("قَانُونِ أُوم")).toBe(normalizeTopicKey("قانون اوم"));
    expect(normalizeTopicKey("الإسكاتة")).toBe(normalizeTopicKey("الاسكاته"));
  });

  it("يرفض نصًا بلا كلمات معنوية", () => {
    expect(normalizeTopicKey("؟ ؟ !")).toBeNull();
    expect(normalizeTopicKey("")).toBeNull();
  });

  it("يقتطع إلى 8 كلمات معنوية كحد أقصى", () => {
    const key = normalizeTopicKey("واحد اثنين ثلاثة اربعة خمسة ستة سبعة ثمانية تسعة عشرة");
    expect((key ?? "").split("-").length).toBeLessThanOrEqual(8);
  });
});

describe("filterApprovedItems — البوابة الوحيدة للاسترجاع", () => {
  it("يرجّع approved فقط — المسودة/المرفوض/المؤرشف/الملغي لا يظهرون أبدًا", () => {
    const items = [
      row({ id: "a", status: "draft" }),
      row({ id: "b", status: "in_review" }),
      row({ id: "c", status: "verified" }),
      row({ id: "d", status: "approved" }),
      row({ id: "e", status: "rejected" }),
      row({ id: "f", status: "archived" }),
      row({ id: "g", status: "superseded" }),
      row({ id: "h", status: "HACKED_APPROVED" as unknown as KnowledgeItemRow["status"] }),
    ];
    const out = filterApprovedItems(items);
    expect(out.map((i) => i.id)).toEqual(["d"]);
  });

  it("يرفض المحتوى الخاص حتى لو كانت حالته approved", () => {
    expect(filterApprovedItems([row({ visibility: "private" })])).toEqual([]);
  });

  it("يرفض صفًا بلا محتوى أو بحالة ناقصة", () => {
    expect(filterApprovedItems([row({ content: "   " })])).toEqual([]);
    expect(filterApprovedItems([row({ status: "" })])).toEqual([]);
    expect(filterApprovedItems([])).toEqual([]);
  });

  it("يسند المصدر لكل عنصر (kind + تسمية)", () => {
    const [item] = filterApprovedItems([row()]);
    expect(item.sourceKind).toBe("document");
    expect(item.sourceLabel).toContain("مرجع الفيزياء");
  });
});

describe("buildKnowledgePromptBlock — كتلة Zone 2", () => {
  it("يرجّع null بلا عناصر معتمدة (لا غلاف فارغ)", () => {
    expect(buildKnowledgePromptBlock([])).toBeNull();
    expect(buildKnowledgePromptBlock([row({ status: "draft" })])).toBeNull();
  });

  it("يبني كتلة بالتسمية المعتمدة وبإسناد مصدر لكل عنصر", () => {
    const block = buildKnowledgePromptBlock([row()]);
    expect(block).not.toBeNull();
    expect(block!.label).toBe(KNOWLEDGE_BLOCK_LABEL);
    expect(block!.content).toContain("[KB 11111111-1111-4111-8111-111111111111 • v1");
    expect(block!.content).toContain("المصدر:");
  });

  it("يحترم سقف 5 عناصر لكل كتلة", () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      row({ id: `id-${i}`.padEnd(36, "0"), content: `معلومة رقم ${i}` }),
    );
    const block = buildKnowledgePromptBlock(items)!;
    expect(block.content.split("\n").length).toBe(MAX_KB_ITEMS_PER_BLOCK);
  });

  it("يقتطع العنصر الأطول من حد الكتلة (يُقتطع لا يُرفض)", () => {
    const long = "ك".repeat(KB_ITEM_PROMPT_MAX_CHARS + 500);
    const block = buildKnowledgePromptBlock([row({ content: long })])!;
    expect(block.content.length).toBeLessThan(KB_ITEM_PROMPT_MAX_CHARS + 200);
    expect(block.content).toContain("المصدر:");
  });

  it("السقف الإجمالي للكتلة لا يُتجاوز حتى مع maxItems مخصص", () => {
    const items = Array.from({ length: 5 }, (_, i) =>
      row({ id: `x${i}`.padEnd(36, "0"), content: "م".repeat(1500) }),
    );
    const block = buildKnowledgePromptBlock(items, { maxItems: 5 })!;
    expect(block.content.length).toBeLessThanOrEqual(KB_BLOCK_MAX_CHARS);
  });

  it("formatKnowledgeItem يحافظ على الإسناد حتى بلا مصدر (غير محدد صراحة)", () => {
    const [item] = filterApprovedItems([row({ primarySource: null })]);
    const line = formatKnowledgeItem(item);
    expect(line).toContain("(المصدر: غير محدد)");
  });
});
