/**
 * اختبارات محرك نمط الدكتور — مُحقِّق ملخص النمط والـprompt (pure).
 *
 * يثبت:
 *   1) الملخص السليم بيعدي، والناقص (أنواع فاضية/صعوبة ناقصة) يترفض.
 *   2) الحقول غير النصية/المصفوفات الخاطئة تتشال أو تخلي الرفض.
 *   3) القص على حدود الطول شغال.
 *   4) الـprompt فيه العقد الحاكم: ممنوع نسخ أسئلة النمط أو اختراع محتوى.
 */

import { describe, it, expect } from "vitest";

import {
  validateProfessorStyleSummary,
  professorTrainPrompt,
  professorStyleDirective,
  analyzePrompt,
  PROFESSOR_SOURCE_MIN_CHARS,
} from "../professor-style";

const VALID = {
  questionTypes: ["mcq", "essay", "solve"],
  difficultyLevel: "متوسط — مسائل وتعريفات",
  phrasingNotes: ["يبدأ بـ«اشرح»", "أسئلة قصيرة مباشرة"],
  recurringTopics: ["النهايات", "الاشتقاق"],
  marksDistribution: "١٠ درجات لكل مسألة",
  notes: null,
};

describe("validateProfessorStyleSummary", () => {
  it("الملخص السليم بيعدي بكل حقوله", () => {
    const out = validateProfessorStyleSummary(VALID);
    expect(out.questionTypes).toHaveLength(3);
    expect(out.marksDistribution).toContain("١٠");
  });

  it("أنواع أسئلة فاضية ⇒ رفض", () => {
    expect(() =>
      validateProfessorStyleSummary({ ...VALID, questionTypes: [] })
    ).toThrow();
    expect(() =>
      validateProfessorStyleSummary({ ...VALID, questionTypes: "mcq" })
    ).toThrow();
  });

  it("صعوبة ناقصة ⇒ رفض", () => {
    expect(() => validateProfessorStyleSummary({ ...VALID, difficultyLevel: "  " })).toThrow();
    expect(() => validateProfessorStyleSummary({ ...VALID, difficultyLevel: 5 })).toThrow();
  });

  it("ملاحظات صياغة فاضية ⇒ رفض (مفيش تحليل بدون نمط صياغة)", () => {
    expect(() => validateProfessorStyleSummary({ ...VALID, phrasingNotes: [] })).toThrow();
  });

  it("المواضيع المتكررة اختيارية — فاضية تتقبل", () => {
    const out = validateProfessorStyleSummary({ ...VALID, recurringTopics: [] });
    expect(out.recurringTopics).toEqual([]);
  });

  it("الحقول الطويلة تتقص على الحدود", () => {
    const long = "س".repeat(500);
    const out = validateProfessorStyleSummary({
      ...VALID,
      difficultyLevel: long,
      marksDistribution: long,
    });
    expect(out.difficultyLevel!.length).toBeLessThanOrEqual(200);
    expect(out.marksDistribution!.length).toBeLessThanOrEqual(300);
  });

  it("غير الobject ⇒ رفض", () => {
    expect(() => validateProfessorStyleSummary("نص")).toThrow();
    expect(() => validateProfessorStyleSummary(null)).toThrow();
  });
});

describe("الـprompts — العقد الحاكم", () => {
  it("تحليل: ممنوع اختراع أسئلة، مبنية على النص فقط", () => {
    const p = analyzePrompt("الرياضيات");
    expect(p).toContain("الرياضيات");
    expect(p).toContain("ممنوع تخترع");
  });

  it("توليد: النمط وصف أسلوب + ممنوع النسخ من نص النمط أو اختراع محتوى", () => {
    const p = professorTrainPrompt(
      "الشبكات",
      validateProfessorStyleSummary(VALID),
      8,
      ""
    );
    expect(p).toContain("جديدة تمامًا");
    expect(p).toContain("ممنوع");
    expect(p).toContain("mcq");
    expect(p).toContain("الشبكات");
  });

  it("عتبة أقل نص امتحان معقولة (٥٠ حرف)", () => {
    expect(PROFESSOR_SOURCE_MIN_CHARS).toBe(50);
  });
});

describe("professorStyleDirective — توجيه موحد للشرح والأسئلة", () => {
  it("بيضمّن صياغة الدكتور وأنواع أسئلته ومواضيعه", () => {
    const d = professorStyleDirective(validateProfessorStyleSummary(VALID));
    expect(d).toContain("أسلوب الدكتور");
    expect(d).toContain("يبدأ بـ«اشرح»");
    expect(d).toContain("mcq");
    expect(d).toContain("النهايات");
    expect(d).toContain("ممنوع تخترع");
  });

  it("ملخص فاضي تمامًا ⇒ نص فاضي — مفيش توجيه بلا بيانات", () => {
    const empty = professorStyleDirective({
      questionTypes: [],
      difficultyLevel: "",
      phrasingNotes: [],
      recurringTopics: [],
      marksDistribution: null,
      notes: null,
    });
    expect(empty).toBe("");
  });
});
