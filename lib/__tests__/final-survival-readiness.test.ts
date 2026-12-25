/**
 * ⚡ اختبارات تقرير الجاهزية — إشارات التشخيص (pure).
 *
 * يثبت:
 *   1) مطابقة أسماء المواد بتسامح المسافات وحالة الأحرف.
 *   2) latest = أحدث قياس (الصفوف متظمة أحدث-أولاً)، وaverage = متوسط مقرّب.
 *   3) weak فقط لو آخر قياس < 60 — القديم الضعيف مابيكذّبش الحاضر.
 *   4) مادة من غير قياسات ⇒ latest/average null ومفيش weak (نقص ≠ ضعف).
 */

import { describe, it, expect } from "vitest";

import {
  diagnosticSignals,
  signalVerdict,
  normalizeSubjectKey,
  WEAK_THRESHOLD,
} from "../final-survival";

describe("normalizeSubjectKey", () => {
  it("بيوّحّد المسافات وحالة الأحرف", () => {
    expect(normalizeSubjectKey("  التفاضل   والتكامل ")).toBe("التفاضل والتكامل");
    expect(normalizeSubjectKey("Cryptography")).toBe("cryptography");
    expect(normalizeSubjectKey("CRYPTOGRAPHY")).toBe("cryptography");
  });
});

describe("diagnosticSignals", () => {
  it("مطابقة الاسم بتسامح المسافات والحالة", () => {
    const signals = diagnosticSignals(
      [{ subjectName: "cryptography", scorePercentage: 72 }],
      ["Cryptography"]
    );
    expect(signals[0]?.sessions).toBe(1);
    expect(signals[0]?.latest).toBe(72);
  });

  it("latest = الأحدث (الصفوف أحدث-أولاً) وaverage = متوسط مقرّب", () => {
    const signals = diagnosticSignals(
      [
        { subjectName: "شبكات", scorePercentage: 80 },
        { subjectName: "شبكات", scorePercentage: 55 },
        { subjectName: "شبكات", scorePercentage: 70 },
      ],
      ["شبكات"]
    );
    expect(signals[0]?.latest).toBe(80);
    expect(signals[0]?.average).toBe(Math.round((80 + 55 + 70) / 3)); // 68
    expect(signals[0]?.sessions).toBe(3);
  });

  it("weak من آخر قياس فقط — القديم الضعيف مابيكذّبش", () => {
    const signals = diagnosticSignals(
      [
        { subjectName: "م", scorePercentage: 85 }, // أحدث — كويس
        { subjectName: "م", scorePercentage: 45 }, // أقدم — ضعيف
      ],
      ["م"]
    );
    expect(signals[0]?.weak).toBe(false);
  });

  it("weak لما آخر قياس تحت العتبة", () => {
    const signals = diagnosticSignals(
      [{ subjectName: "م", scorePercentage: WEAK_THRESHOLD - 1 }],
      ["م"]
    );
    expect(signals[0]?.weak).toBe(true);
    expect(signalVerdict(signals[0]!)).toContain("تدريب");
  });

  it("مادة من غير قياسات ⇒ null/null وصادقة — مش ضعيفة", () => {
    const signals = diagnosticSignals([{ subjectName: "تانية", scorePercentage: 90 }], ["م"]);
    expect(signals[0]?.latest).toBeNull();
    expect(signals[0]?.average).toBeNull();
    expect(signals[0]?.weak).toBe(false);
    expect(signalVerdict(signals[0]!)).toContain("مفيش قياس");
  });

  it("القياسات بغير نسبة (null) بتتشال من الحساب", () => {
    const signals = diagnosticSignals(
      [
        { subjectName: "م", scorePercentage: null },
        { subjectName: "م", scorePercentage: 75 },
      ],
      ["م"]
    );
    expect(signals[0]?.latest).toBe(75);
    expect(signals[0]?.sessions).toBe(2);
  });
});

import { lessonQuizSignal } from "../final-survival";

describe("lessonQuizSignal", () => {
  it("بيعد المحاولات المكتملة على أيام الخطة فقط", () => {
    const s = lessonQuizSignal(
      [
        { passed: true, dayId: "d1" },
        { passed: false, dayId: "d1" },
        { passed: true, dayId: "d2" },
        { passed: true, dayId: "d-other-plan" },
        { passed: true, dayId: null },
      ],
      new Set(["d1", "d2"])
    );
    expect(s.attempts).toBe(3);
    expect(s.passed).toBe(2);
    expect(s.passRate).toBe(67);
  });

  it("مفيش محاولات ⇒ rate null — نقص ≠ صفر", () => {
    const s = lessonQuizSignal([{ passed: true, dayId: "d1" }], new Set(["d2"]));
    expect(s.attempts).toBe(0);
    expect(s.passRate).toBeNull();
  });

  it("محاولات مش متكمّلة (passed null) بتتحسب محاولة بلا نجاح", () => {
    const s = lessonQuizSignal(
      [
        { passed: null, dayId: "d1" },
        { passed: true, dayId: "d1" },
      ],
      new Set(["d1"])
    );
    expect(s.attempts).toBe(2);
    expect(s.passed).toBe(1);
    expect(s.passRate).toBe(50);
  });
});

/* ── weakLecturesFromBreakdown — ربط التشخيص بالخطة ── */
import {
  weakLecturesFromBreakdown,
  type AiQuestionRef,
  type AiBreakdownRow,
} from "../final-survival";

describe("weakLecturesFromBreakdown", () => {
  const questions: AiQuestionRef[] = [
    { questionId: "q1", lectureId: "L1" },
    { questionId: "q2", lectureId: "L1" },
    { questionId: "q3", lectureId: "L2" },
    { questionId: "q4", lectureId: "L2" },
    { questionId: "q5", lectureId: null }, // بدون محاضرة — يتشال
  ];

  it("بيحسب الدقة لكل محاضرة ويرجّع الضعيفة بس مرتبة", () => {
    const breakdown: AiBreakdownRow[] = [
      { question_id: "q1", is_correct: true },
      { question_id: "q2", is_correct: false }, // L1 = 50%
      { question_id: "q3", is_correct: true },
      { question_id: "q4", is_correct: true }, // L2 = 100%
      { question_id: "q5", is_correct: false },
    ];
    const weak = weakLecturesFromBreakdown(questions, breakdown);
    expect(weak).toHaveLength(1);
    expect(weak[0]).toEqual({ lectureId: "L1", accuracy: 0.5 });
  });

  it("محاضرة من غير أي إجابة صحيحة = 0% وضعيفة", () => {
    const breakdown: AiBreakdownRow[] = [
      { question_id: "q1", is_correct: false },
      { question_id: "q2", is_correct: false },
    ];
    const weak = weakLecturesFromBreakdown(questions, breakdown);
    expect(weak[0]).toEqual({ lectureId: "L1", accuracy: 0 });
  });

  it("كل المحاضرات فوق العتبة ⇒ مفيش ضعف", () => {
    const breakdown: AiBreakdownRow[] = [
      { question_id: "q1", is_correct: true },
      { question_id: "q2", is_correct: true },
      { question_id: "q3", is_correct: true },
      { question_id: "q4", is_correct: false }, // L2 = 50%? لأ — 1/2 = 50 < 60
    ];
    const weak = weakLecturesFromBreakdown(questions, breakdown);
    expect(weak.map((w) => w.lectureId)).toEqual(["L2"]);
  });
});

/* ── lectureMastery — Phase 1: Adaptive Intelligence ── */
import {
  lectureMastery,
  lectureEvidenceFromQuizzes,
  lectureEvidenceFromAiSessions,
  type LectureEvidence,
  type QuizAttemptRow,
} from "../final-survival";

describe("lectureMastery", () => {
  it("محاضرة متقنة (أول مرة 90%) ⇒ مفيش تدخل", () => {
    const m = lectureMastery(
      [{ lectureId: "L1", scorePct: 90, kind: "lesson_quiz" }],
      ["L1"]
    )[0];
    expect(m.status).toBe("solid");
    expect(m.need).toBe("none");
    expect(m.latest).toBe(90);
  });

  it("ضعيفة (آخر قياس 40%) ⇒ تدريب إضافي", () => {
    const m = lectureMastery(
      [{ lectureId: "L1", scorePct: 40, kind: "ai_diagnostic" }],
      ["L1"]
    )[0];
    expect(m.status).toBe("weak");
    expect(m.need).toBe("extra_training");
    expect(m.failedAttempts).toBe(1);
  });

  it("🔑 النجاح بعد فشلين (61%) بيتعامل مختلف عن المتقن — النمط يحكم", () => {
    const evidence: LectureEvidence[] = [
      { lectureId: "L1", scorePct: 61, kind: "lesson_quiz" }, // أحدث
      { lectureId: "L1", scorePct: 30, kind: "lesson_quiz" },
      { lectureId: "L1", scorePct: 45, kind: "lesson_quiz" },
    ];
    const m = lectureMastery(evidence, ["L1"])[0];
    // آخر قياس ناجح فوق العتبة لكن نمط الفشل متكرر.
    expect(m.latest).toBe(61);
    expect(m.failedAttempts).toBe(2);
    expect(m.status).toBe("shaky");
    expect(m.need).toBe("extra_training");
  });

  it("shaky بدون تكرار فشل ⇒ مراجعة مش تدريب مكثف", () => {
    const m = lectureMastery(
      [{ lectureId: "L1", scorePct: 70, kind: "lesson_quiz" }],
      ["L1"]
    )[0];
    expect(m.status).toBe("shaky");
    expect(m.need).toBe("review");
  });

  it("مفيش قياس ⇒ صادق: no_evidence ومفيش ادعاء", () => {
    const m = lectureMastery([], ["L1"])[0];
    expect(m.status).toBe("no_evidence");
    expect(m.latest).toBeNull();
    expect(m.average).toBeNull();
  });
});

describe("lectureEvidenceFromQuizzes / FromAiSessions", () => {
  it("كويز اليوم بيتوزع على محاضرات اليوم كلها", () => {
    const rows: QuizAttemptRow[] = [
      { dayId: "d1", score: 3, total: 5 }, // 60%
    ];
    const ev = lectureEvidenceFromQuizzes(rows, new Map([["d1", ["L1", "L2"]]]));
    expect(ev).toHaveLength(2);
    expect(ev.every((e) => e.scorePct === 60 && e.kind === "lesson_quiz")).toBe(true);
  });

  it("يوم بدون محاضرات أو total صفر بيتشال", () => {
    const rows: QuizAttemptRow[] = [
      { dayId: null, score: 3, total: 5 },
      { dayId: "d1", score: 0, total: 0 },
      { dayId: "d2", score: 5, total: 5 },
    ];
    const ev = lectureEvidenceFromQuizzes(rows, new Map([["d2", ["L1"]]]));
    expect(ev).toEqual([{ lectureId: "L1", scorePct: 100, kind: "lesson_quiz" }]);
  });

  it("جلسة تشخيص بتقيس محاضراتها المصدرية، والجلسة بلا نسبة تتشال", () => {
    const ev = lectureEvidenceFromAiSessions([
      { lectureIds: ["L1", "L2"], scorePct: 45 },
      { lectureIds: ["L3"], scorePct: null },
    ]);
    expect(ev).toEqual([
      { lectureId: "L1", scorePct: 45, kind: "ai_diagnostic" },
      { lectureId: "L2", scorePct: 45, kind: "ai_diagnostic" },
    ]);
  });
});
