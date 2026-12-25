// lib/ai/knowledge/__tests__/kb-extraction.test.ts
// Phase 5 — الاستخراج يولّد مسودة دائمًا: لا مسار اعتماد تلقائي إطلاقًا.

import { describe, it, expect } from "vitest";
import {
  toDraftKnowledgeItem,
  parseKnowledgeCandidates,
  assertDraftStatus,
  sanitizeKnowledgeSourceInput,
  KB_EXTRACTION_SYSTEM,
} from "../kb-extraction";
import { MAX_KB_CANDIDATES_PER_EXTRACTION } from "../kb-types";

const CANDIDATE = {
  topic: "قانون أوم",
  content: "التيار المار في موصل يتناسب طرديًا مع فرق الجهد عInverse مع المقاومة.",
  language: "ar",
};

describe("toDraftKnowledgeItem — مسودة دائمًا", () => {
  it("ينشئ مسودة status=draft وversion=1 دائمًا", () => {
    const draft = toDraftKnowledgeItem(CANDIDATE, { createdBy: "user-1" });
    expect(draft).not.toBeNull();
    expect(draft!.status).toBe("draft");
    expect(draft!.visibility).toBe("private");
    expect(draft!.version).toBe(1);
  });

  it("حتى لو حاول المتصل تمرير حالة معتمدة في الكائن — تبقى draft", () => {
    const draft = toDraftKnowledgeItem({
      ...CANDIDATE,
      status: "approved",
    } as unknown as typeof CANDIDATE);
    expect(draft!.status).toBe("draft");
  });

  it("assertDraftStatus يرمي على أي حالة غير draft (لا مسار اعتماد من الاستخراج)", () => {
    expect(() => assertDraftStatus("approved")).toThrow(/draft فقط/);
    expect(() => assertDraftStatus("verified")).toThrow();
    expect(assertDraftStatus("draft")).toBe("draft");
  });

  it("برومبت الاستخراج يحظر المحتوى الشخصي والنقل الحرفي من المحادثة", () => {
    expect(KB_EXTRACTION_SYSTEM).toContain("معلومات شخصية");
    expect(KB_EXTRACTION_SYSTEM).toContain("ممنوع نقل نص من رسالة الطالب حرفيًا");
    expect(KB_EXTRACTION_SYSTEM).toContain('{"items": []}');
  });
});

describe("صلاحية المرشح", () => {
  it("يرفض مرشحًا بلا موضوع قابل للتطبيع أو بلا محتوى", () => {
    expect(toDraftKnowledgeItem({ topic: "؟؟", content: "نص صالح هنا" })).toBeNull();
    expect(toDraftKnowledgeItem({ topic: "موضوع صالح", content: "  " })).toBeNull();
    expect(toDraftKnowledgeItem(null as unknown as typeof CANDIDATE)).toBeNull();
  });

  it("يطبّع الموضوع عربيًا في topicKey", () => {
    const draft = toDraftKnowledgeItem({ topic: "قَانُونِ أُوم", content: "معلومة صالحة" });
    expect(draft!.topicKey).toBe(normalized("قانون اوم"));
  });

  function normalized(text: string): string {
    return text
      .toLowerCase()
      .replace(/[إأآا]/g, "ا")
      .replace(/ة/g, "ه")
      .split(/\s+/)
      .join("-");
  }

  it("يقصّ المحتوى إلى حد الجدول (4000) ولا يرفضه", () => {
    const draft = toDraftKnowledgeItem({ topic: "موضوع", content: "ع".repeat(5000) });
    expect(draft!.content.length).toBe(4000);
  });

  it("لغة غير صالحة ⇒ null (لا تخمين)", () => {
    const draft = toDraftKnowledgeItem({ ...CANDIDATE, language: "fr" });
    expect(draft!.language).toBeNull();
  });

  it("مصدر غير معروف النوع ⇒ يُسقط (لا مصدر مختلق)", () => {
    const draft = toDraftKnowledgeItem(CANDIDATE, {
      source: { kind: "hacked" as unknown as "web", url: "https://x" },
    });
    expect(draft!.source).toBeNull();
  });
});

describe("parseKnowledgeCandidates — مدقق مخرجات LLM", () => {
  it("يرفض أي شيء ليس {items: [...]}", () => {
    expect(parseKnowledgeCandidates(null)).toEqual([]);
    expect(parseKnowledgeCandidates([1, 2])).toEqual([]);
    expect(parseKnowledgeCandidates({ nope: true })).toEqual([]);
  });

  it("يتخطى العناصر الفاسدة ويقبل الصالحة", () => {
    const out = parseKnowledgeCandidates({
      items: [
        { topic: "موضوع صالح", content: "معلومة صالحة وكافية هنا" },
        { topic: "", content: "بلا موضوع" },
        { topic: "بلا محتوى", content: "" },
        "not-an-object",
      ],
    });
    expect(out.length).toBe(1);
    expect(out[0].topic).toBe("موضوع صالح");
  });

  it("dedupe بالموضوع المطبّع + سقف 3 مرشحين", () => {
    const items = [
      { topic: "قانون أوم", content: "الأول" },
      { topic: "قَانُونِ أُوم", content: "التاني — نفس الموضوع بعد التطبيع" },
      { topic: "قوانين نيوتن", content: "معلومة نيوتن" },
      { topic: "قوانين الديناميكا", content: "معلومة ديناميكا" },
      { topic: "قوانين الديناميكا الحرارية", content: "معلومة حرارية" },
    ];
    const out = parseKnowledgeCandidates({ items });
    expect(out.length).toBe(MAX_KB_CANDIDATES_PER_EXTRACTION);
    expect(out.map((c) => c.topic)).not.toContain("قَانُونِ أُوم");
  });
});
