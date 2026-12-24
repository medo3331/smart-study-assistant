// lib/academy/__tests__/placement.test.ts
//
// Phase 4 — اختبارات تصحيح اختبار تحديد المستوى الحتمي + أمان عدم تسريب الإجابات.

import { describe, it, expect } from "vitest";
import {
  PLACEMENT_QUESTIONS,
  buildClientPlacementQuiz,
  scorePlacement,
} from "../placement";

function allCorrectAnswers() {
  return PLACEMENT_QUESTIONS.map((q) => ({ questionId: q.id, choice: q.correctIndex }));
}

describe("الواجهة الآمنة للعميل — الإجابات لا تغادر السيرفر", () => {
  it("لا correctIndex ولا أي حقل إجابة في JSON الكامل", () => {
    const json = JSON.stringify(buildClientPlacementQuiz());
    expect(json).not.toContain("correctIndex");
    expect(json).not.toContain("correct");
    for (const q of PLACEMENT_QUESTIONS) {
      // حتى نص الإجابة الصحيحة وحده لا يكفي للكشف — لكن التأكد أن البنك
      // كاملًا لا ينزّله العميل: عدد الأسئلة والخيارات يطابق فقط.
      expect(q.options.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("عدد الأسئلة والخيارات مطابق للبنك السيرفر", () => {
    const client = buildClientPlacementQuiz();
    expect(client.length).toBe(PLACEMENT_QUESTIONS.length);
    client.forEach((q, i) => {
      expect(q.id).toBe(PLACEMENT_QUESTIONS[i].id);
      expect(q.options).toEqual(PLACEMENT_QUESTIONS[i].options);
    });
  });
});

describe("scorePlacement — تصحيح حتمي", () => {
  it("كل الإجابات صحيحة ⇒ intermediate 100% وبداية من الدوال", () => {
    const report = scorePlacement(allCorrectAnswers());
    expect(report.level).toBe("intermediate");
    expect(report.percent).toBe(100);
    expect(report.correctCount).toBe(report.totalCount);
    expect(report.startingLessonId).toBe("functions");
  });

  it("كل الإجابات خاطئة ⇒ beginner 0% وبداية من المتغيرات", () => {
    const answers = PLACEMENT_QUESTIONS.map((q) => ({
      questionId: q.id,
      choice: (q.correctIndex + 1) % q.options.length,
    }));
    const report = scorePlacement(answers);
    expect(report.level).toBe("beginner");
    expect(report.percent).toBe(0);
    expect(report.startingLessonId).toBe("variables-types");
  });

  it("حدود المستويات: 75% ⇒ intermediate، و50% ⇒ elementary", () => {
    // 8 أسئلة: 6 صحيحة = 75% بالضبط.
    const sixCorrect = allCorrectAnswers().map((a, i) =>
      i < 6 ? a : { questionId: a.questionId, choice: -1 },
    );
    expect(scorePlacement(sixCorrect).level).toBe("intermediate");

    const fourCorrect = allCorrectAnswers().map((a, i) =>
      i < 4 ? a : { questionId: a.questionId, choice: -1 },
    );
    const report = scorePlacement(fourCorrect);
    expect(report.percent).toBe(50);
    expect(report.level).toBe("elementary");
    expect(report.startingLessonId).toBe("conditions");
  });

  it("أسئلة مجهولة أو choices غير صالحة تُعدّ خاطئة (سلوك آمن)", () => {
    const report = scorePlacement([
      { questionId: "unknown-question", choice: 0 },
      ...allCorrectAnswers().slice(1).map((a) => ({ ...a, choice: 999 })),
    ]);
    expect(report.correctCount).toBe(0);
    expect(report.level).toBe("beginner");
  });

  it("تقرير byTopic يجمع الصحيحة/الإجمالي لكل موضوع", () => {
    const report = scorePlacement(allCorrectAnswers());
    const total = report.byTopic.reduce((sum, t) => sum + t.total, 0);
    expect(total).toBe(PLACEMENT_QUESTIONS.length);
    expect(report.byTopic.every((t) => t.correct === t.total)).toBe(true);
  });

  it("نفس الإجابات ⇒ نفس النتيجة دايمًا (حتمية)", () => {
    const answers = allCorrectAnswers().slice(0, 5);
    expect(scorePlacement(answers)).toEqual(scorePlacement(answers));
  });
});
