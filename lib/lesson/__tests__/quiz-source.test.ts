import { describe, expect, it } from "vitest";

import {
  MAX_QUIZ_SOURCE_CHARS,
  MAX_QUIZ_UNIT_ENTRY_CHARS,
  QUIZ_SOURCE_FENCE,
  buildQuizSourceText,
} from "../quiz-source";

const cited = (text: string) => ({
  sections: [{ heading: "الفكرة", claims: [{ text, seg: 1 }] }],
});

describe("buildQuizSourceText", () => {
  it("بيبني السياق من شروح الوحدات مع وصف «شريحة N» بترتيب الأرقام", () => {
    const text = buildQuizSourceText({
      unitExplanations: {
        "2": { general: { kind: "cited", cited: cited("شرح الشريحة التانية"), text: null, summaryLine: "", generatedAt: "2026-01-01", model: null } },
        "1": { general: { kind: "text", cited: null, text: "شرح الشريحة الأولى", summaryLine: "", generatedAt: "2026-01-01", model: null } },
      },
    });
    expect(text).toContain("【شريحة 1】");
    expect(text).toContain("【شريحة 2】");
    expect(text).toContain("شرح الشريحة الأولى");
    expect(text).toContain("شرح الشريحة التانية");
    expect(text.indexOf("شريحة 1")).toBeLessThan(text.indexOf("شريحة 2"));
  });

  it("بيفضّل الشرح cited على النص المشتق داخل نفس الوحدة", () => {
    const text = buildQuizSourceText({
      unitExplanations: {
        "1": { general: { kind: "cited", cited: cited("نقطة السؤال"), text: "نص fallback", summaryLine: "", generatedAt: "x", model: null } },
      },
    });
    expect(text).toContain("نقطة السؤال");
    expect(text).not.toContain("نص fallback");
  });

  it("بيضيف الشرح على مستوى الدرس كطبقة تانية (نص مباشر أو cited)", () => {
    const withString = buildQuizSourceText({ explanation: "شرح الدرس كله نص" });
    expect(withString).toContain("شرح الدرس كله نص");

    const withCited = buildQuizSourceText({ citedExplanation: cited("قسم الدرس") });
    expect(withCited).toContain("قسم الدرس");
  });

  it("الأشكال التالفة ⇒ نص فاضي بصدق (بدون رفض)", () => {
    expect(buildQuizSourceText({})).toBe("");
    expect(buildQuizSourceText({ explanation: 42, unitExplanations: "خطأ", citedExplanation: [] })).toBe("");
    expect(
      buildQuizSourceText({
        unitExplanations: { "1": { general: { kind: "cited", cited: null, text: "   ", summaryLine: "", generatedAt: "x", model: null } } },
      })
    ).toBe("");
  });

  it("سقف حروف الوحدة والسقف الكلي محترمان", () => {
    const longUnit = "م".repeat(MAX_QUIZ_UNIT_ENTRY_CHARS + 500);
    const perUnit = buildQuizSourceText({
      unitExplanations: { "1": { general: { kind: "text", cited: null, text: longUnit, summaryLine: "", generatedAt: "x", model: null } } },
    });
    expect(perUnit.length).toBeLessThanOrEqual(MAX_QUIZ_UNIT_ENTRY_CHARS + "【شريحة 1】\n".length);

    const store: Record<string, unknown> = {};
    for (let i = 1; i <= 30; i++) {
      store[String(i)] = { general: { kind: "text", cited: null, text: "ن".repeat(900), summaryLine: "", generatedAt: "x", model: null } };
    }
    const total = buildQuizSourceText({ unitExplanations: store });
    expect(total.length).toBeLessThanOrEqual(MAX_QUIZ_SOURCE_CHARS);
    expect(total).toContain(QUIZ_SOURCE_FENCE);
  });

  it("مفاتيح الوحدات المركّبة (styles/bilingual) بتتقرا كلها", () => {
    const text = buildQuizSourceText({
      unitExplanations: {
        "1": {
          "detailed__academic__bilingual": { kind: "text", cited: null, text: "شرح تفصيلي أكاديمي", summaryLine: "", generatedAt: "x", model: null },
          general: { kind: "text", cited: null, text: "شرح عام", summaryLine: "", generatedAt: "x", model: null },
        },
      },
    });
    expect(text).toContain("شرح عام");
    expect(text).toContain("شرح تفصيلي أكاديمي");
  });
});
