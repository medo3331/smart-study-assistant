/**
 * 📄 P4 — اختبارات خدمة شرح الصفحة (lib/ai/page-explain.ts) — دوال نقية.
 *
 * تثبت:
 *   1) الصفحة الصالحة ⇒ نص جاهز للبرومبث (مع القص عند السقف).
 *   2) الصفحة خارج النطاق ⇒ رفض PAGE_OUT_OF_RANGE (لا اختراع).
 *   3) الصفحة غير المقروءة/الفارغة ⇒ رفض PAGE_UNREADABLE.
 *   4) refId ثابت عبر إعادة المحاولة (نفس السؤال) ومختلف لسؤال مختلف.
 *   5) البرومبث صارم: الشرح من الصفحة فقط + سطر استشهاد متوقع.
 */

import { describe, it, expect } from "vitest";

import {
  buildPageExplainPrompt,
  explainRefId,
  extractCitationLine,
  preparePageForExplain,
  questionRefHash,
  type DocumentUnitsPage,
} from "@/lib/ai/page-explain";

const UNITS: DocumentUnitsPage[] = [
  { page: 1, text: "", empty: true },
  {
    page: 2,
    text: "التجارة الإلكترونية هي تبادل السلع والخدمات عبر الشبكات الإلكترونية، ومن أنواعها B2B وB2C.",
    empty: false,
  },
  { page: 3, text: "", empty: false }, // مفهرسة بنص فاضي — غير مقروءة فعليًا
];

describe("preparePageForExplain", () => {
  it("صفحة مقروءة ⇒ ok=true بنصها", () => {
    const prep = preparePageForExplain(UNITS, 2);
    expect(prep.ok).toBe(true);
    if (prep.ok) {
      expect(prep.pageText).toContain("B2B");
      expect(prep.truncated).toBe(false);
    }
  });

  it("صفحة خارج النطاق ⇒ PAGE_OUT_OF_RANGE (لا اختراع لصفحة غير موجودة)", () => {
    expect(preparePageForExplain(UNITS, 99)).toEqual({
      ok: false,
      reason: "PAGE_OUT_OF_RANGE",
    });
    expect(preparePageForExplain(UNITS, 0)).toEqual({
      ok: false,
      reason: "PAGE_OUT_OF_RANGE",
    });
  });

  it("صفحة فارغة (فشل OCR/رؤية) ⇒ PAGE_UNREADABLE", () => {
    expect(preparePageForExplain(UNITS, 1)).toEqual({
      ok: false,
      reason: "PAGE_UNREADABLE",
    });
  });

  it("صفحة مفهرسة بنص فاضي ⇒ PAGE_UNREADABLE (النص الفاضي غير قابل للشرح)", () => {
    expect(preparePageForExplain(UNITS, 3)).toEqual({
      ok: false,
      reason: "PAGE_UNREADABLE",
    });
  });

  it("نص أطول من السقف ⇒ يقصّ ويوضّح truncated", () => {
    const longUnits: DocumentUnitsPage[] = [
      { page: 1, text: "أ".repeat(9000), empty: false },
    ];
    const prep = preparePageForExplain(longUnits, 1);
    expect(prep.ok).toBe(true);
    if (prep.ok) {
      expect(prep.truncated).toBe(true);
      expect(prep.pageText.length).toBeLessThanOrEqual(8000);
    }
  });
});

describe("explainRefId — عقد idempotency", () => {
  it("نفس (طالب×مستند×صفحة×سؤال) ⇒ نفس المرجع عبر إعادة المحاولة", () => {
    const a = explainRefId("u1", "d1", 35, "فهمني B2B");
    const b = explainRefId("u1", "d1", 35, "فهمني B2B");
    expect(a).toBe(b);
    expect(a).toMatch(/^doc-explain:u1:d1:35:[0-9a-f]{8}$/);
  });

  it("سؤال مختلف ⇒ مرجع مختلف (عملية مستقلة بحجزها الخاص)", () => {
    expect(explainRefId("u1", "d1", 35, "س1")).not.toBe(
      explainRefId("u1", "d1", 35, "س2"),
    );
  });

  it("صفحة مختلفة ⇒ مرجع مختلف", () => {
    expect(explainRefId("u1", "d1", 1, "")).not.toBe(explainRefId("u1", "d1", 2, ""));
  });

  it("questionRefHash ثابت ومستقل عن حالة الأحرف والفرقاط السابقة/اللاحقة", () => {
    expect(questionRefHash("  SocrateS  ")).toBe(questionRefHash("socrates"));
  });
});

describe("buildPageExplainPrompt — صرامة المصدر", () => {
  it("البرومبث يقصر الشرح على نص الصفحة ويمنع المعرفة الخارجية", () => {
    const { system, prompt } = buildPageExplainPrompt({
      title: "محاضرة التجارة الإلكترونية",
      page: 2,
      pageText: "نص الصفحة",
    });
    expect(system).toContain("لا تخترع");
    expect(prompt).toContain("نص الصفحة");
    expect(prompt).toContain("الصفحة 2");
    expect(prompt).toContain("لا تستخدم أي معرفة خارجية");
    expect(prompt).toContain("[المصدر: محاضرة التجارة الإلكترونية — صفحة 2]");
  });

  it("سؤال الطالب يُدرج كما هو", () => {
    const { prompt } = buildPageExplainPrompt({
      title: "ت",
      page: 1,
      pageText: "ن",
      question: "قارن بين B2B و B2C",
    });
    expect(prompt).toContain("قارن بين B2B و B2C");
  });
});

describe("extractCitationLine", () => {
  it("يستخرج سطر الاستشهاد من رد ملتزم", () => {
    const reply = "شرح…\n[المصدر: محاضرة — صفحة 2]";
    expect(extractCitationLine(reply)).toBe("[المصدر: محاضرة — صفحة 2]");
  });

  it("رد بلا استشهاد ⇒ null", () => {
    expect(extractCitationLine("شرح بلا مصدر")).toBeNull();
  });
});
