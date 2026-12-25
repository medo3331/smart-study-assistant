/**
 * اختبارات تشخيص AI — تنقية مخرجات الموديل وتجميع التفريغ (pure).
 *
 * يثبت:
 *   1) sanitizeGeneratedMcqs يشيل السؤال الناقص/المشوّه ويحتفظ بالسليم.
 *   2) الفهرس الصحيح بره المدى (4+) يتشال — مش بيتخزن في جدول فيه CHECK بس.
 *   3) التكرار بنص السؤال المطبّع بيتشال.
 *   4) السقف (max) بيتحترم.
 *   5) buildDiagnosticTranscript بيلصق المحاضرات بعناوينها.
 */

import { describe, it, expect } from "vitest";

import {
  buildDiagnosticTranscript,
  sanitizeGeneratedMcqs,
  AI_DIAGNOSTIC_MIN_QUESTIONS,
} from "../diagnostic-ai";
import type { Mcq } from "../lecture-study";

function mcq(n: number, overrides: Partial<Mcq> = {}): Mcq {
  return {
    question: `سؤال رقم ${n} عن المادة؟`,
    options: ["أ", "ب", "ج", "د"],
    correctAnswer: n % 4,
    explanation: "لأن كذا",
    ...overrides,
  };
}

describe("sanitizeGeneratedMcqs", () => {
  it("يشيل السؤال الناقص ويحتفظ بالسليم", () => {
    const out = sanitizeGeneratedMcqs([
      mcq(1),
      { question: "", options: ["أ", "ب", "ج", "د"], correctAnswer: 0, explanation: "" },
      mcq(2, { options: ["أ", "ب", "ج"] }),
      mcq(3, { correctAnswer: 7 }),
      "مش سؤال أصلاً",
      null,
    ]);

    // فقط سؤال 1 سليم: 2 اختياراته ٣، و3 فهرسه بره المدى.
    expect(out).toHaveLength(1);
    expect(out[0]?.question).toContain("1");
  });

  it("الاختيار الفاضي يتشال", () => {
    const out = sanitizeGeneratedMcqs([mcq(1, { options: ["أ", "", "ج", "د"] })]);
    expect(out).toHaveLength(0);
  });

  it("التكرار بنص السؤال المطبّع بيتشال", () => {
    const a = mcq(1);
    const b = { ...mcq(1), question: "  سؤال   رقم 1  عن المادة؟ " };
    const out = sanitizeGeneratedMcqs([a, b]);
    expect(out).toHaveLength(1);
  });

  it("السقف بيتحترم", () => {
    const out = sanitizeGeneratedMcqs([mcq(1), mcq(2), mcq(3)], 2);
    expect(out).toHaveLength(2);
  });

  it("غير المصفوفة ⇒ مصفوفة فاضية مش crash", () => {
    expect(sanitizeGeneratedMcqs("نص")).toEqual([]);
    expect(sanitizeGeneratedMcqs(null)).toEqual([]);
  });

  it("أقل عدد مقبول متوافق مع عتبة التوليد", () => {
    expect(AI_DIAGNOSTIC_MIN_QUESTIONS).toBeGreaterThanOrEqual(1);
  });
});

describe("buildDiagnosticTranscript", () => {
  it("بيلصق المحاضرات بعناوينها بالترتيب", () => {
    const text = buildDiagnosticTranscript([
      { id: "a", title: "النهايات", transcriptText: "محتوى أ" },
      { id: "b", title: "الاشتقاق", transcriptText: "محتوى ب" },
    ]);

    expect(text).toContain("## محاضرة: النهايات");
    expect(text).toContain("محتوى أ");
    expect(text.indexOf("النهايات")).toBeLessThan(text.indexOf("الاشتقاق"));
    expect(text).toContain("## محاضرة: الاشتقاق");
  });

  it("مصفوفة فاضية ⇒ نص فاضي (والراوت بيرفضه قبل التوليد)", () => {
    expect(buildDiagnosticTranscript([])).toBe("");
  });
});
