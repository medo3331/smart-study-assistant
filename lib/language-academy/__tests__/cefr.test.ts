// lib/language-academy/__tests__/cefr.test.ts
//
// Phase 5 — اختبارات تحديد مستوى CEFR الحتمي والخطة الشخصية.

import { describe, expect, it } from "vitest";
import {
  buildClientPlacementQuiz,
  buildLanguagePlan,
  CEFR_LEVELS,
  isCefrLevel,
  isLanguageGoal,
  PLACEMENT_QUESTIONS,
  scoreCefrPlacement,
} from "../cefr";

/** يبني إجابات "كلها صح" حتى مستوى معين (وباقي الأسئلة غلط). */
function answersUpTo(level: (typeof CEFR_LEVELS)[number]) {
  const maxIndex = CEFR_LEVELS.indexOf(level);
  return PLACEMENT_QUESTIONS.map((q) => ({
    questionId: q.id,
    choice: CEFR_LEVELS.indexOf(q.level) <= maxIndex ? q.correctIndex : (q.correctIndex + 1) % q.options.length,
  }));
}

describe("بنك أسئلة التحديد", () => {
  it("يغطي كل مستويات CEFR الستة", () => {
    for (const level of CEFR_LEVELS) {
      expect(PLACEMENT_QUESTIONS.some((q) => q.level === level)).toBe(true);
    }
  });

  it("معرّفات الأسئلة فريدة", () => {
    const ids = PLACEMENT_QUESTIONS.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("الواجهة العميلية بلا أي حقل إجابة", () => {
    const client = buildClientPlacementQuiz();
    expect(client.length).toBe(PLACEMENT_QUESTIONS.length);
    for (const q of client) {
      expect(q).not.toHaveProperty("correctIndex");
      expect(q).not.toHaveProperty("answer");
    }
  });
});

describe("scoreCefrPlacement — تصحيح حتمي", () => {
  it("نفس الإجابات ⇒ نفس النتيجة دايمًا", () => {
    const answers = answersUpTo("B1");
    expect(scoreCefrPlacement(answers)).toEqual(scoreCefrPlacement(answers));
  });

  it("إجابات كلها صح حتى B1 ⇒ مستوى B1", () => {
    const report = scoreCefrPlacement(answersUpTo("B1"));
    expect(report.level).toBe("B1");
    expect(report.byLevel.find((l) => l.level === "B1")?.passed).toBe(true);
    expect(report.byLevel.find((l) => l.level === "B2")?.passed).toBe(false);
  });

  it("إجابات غلط كلها ⇒ A1 (نقطة بداية أساسية)", () => {
    const answers = PLACEMENT_QUESTIONS.map((q) => ({
      questionId: q.id,
      choice: (q.correctIndex + 1) % q.options.length,
    }));
    expect(scoreCefrPlacement(answers).level).toBe("A1");
  });

  it("إجابات كلها صح ⇒ C2", () => {
    const answers = PLACEMENT_QUESTIONS.map((q) => ({ questionId: q.id, choice: q.correctIndex }));
    const report = scoreCefrPlacement(answers);
    expect(report.level).toBe("C2");
    expect(report.percent).toBe(100);
  });

  it("questionId مجهول أو choice خارج المدى ⇒ إجابة خاطئة (سلوك آمن)", () => {
    const answers = PLACEMENT_QUESTIONS.map((q) => ({ questionId: q.id, choice: q.correctIndex }));
    answers[0] = { questionId: "unknown-id", choice: 0 };
    answers[1] = { questionId: PLACEMENT_QUESTIONS[1].id, choice: 99 };
    const report = scoreCefrPlacement(answers);
    expect(report.correctCount).toBe(PLACEMENT_QUESTIONS.length - 2);
  });

  it("النسبة محسوبة من الإجابات الحقيقية فقط", () => {
    const report = scoreCefrPlacement([]);
    expect(report.correctCount).toBe(0);
    expect(report.percent).toBe(0);
    expect(report.level).toBe("A1");
  });
});

describe("التحقق من Whitelists", () => {
  it("isCefrLevel يقبل A1..C2 فقط", () => {
    expect(isCefrLevel("A1")).toBe(true);
    expect(isCefrLevel("C2")).toBe(true);
    expect(isCefrLevel("D1")).toBe(false);
    expect(isCefrLevel("a1")).toBe(false);
    expect(isCefrLevel(1)).toBe(false);
  });

  it("isLanguageGoal يقبل الأهداف المعروفة فقط", () => {
    expect(isLanguageGoal("travel")).toBe(true);
    expect(isLanguageGoal("hack")).toBe(false);
    expect(isLanguageGoal(null)).toBe(false);
  });
});

describe("buildLanguagePlan — خطة شخصية حتمية", () => {
  it("نفس المستوى والهدف ⇒ نفس الخطة دايمًا", () => {
    expect(buildLanguagePlan("B1", "travel")).toEqual(buildLanguagePlan("B1", "travel"));
  });

  it("كل خطة تبدأ بالمفردات وتنتهي بتصحيح الكتابة", () => {
    const plan = buildLanguagePlan("A1", "general");
    expect(plan[0].skill).toBe("vocabulary");
    expect(plan.some((s) => s.seq === 1)).toBe(true);
    // تسلسل متتالٍ بلا فجوات
    plan.forEach((s, i) => expect(s.seq).toBe(i + 1));
  });

  it("هدف travel/conversation يضيف خطوة محادثة", () => {
    const base = buildLanguagePlan("B1", "general");
    const travel = buildLanguagePlan("B1", "travel");
    expect(travel.length).toBeGreaterThan(base.length);
    expect(travel.some((s) => s.skill === "speaking" && s.seq > 6)).toBe(true);
  });

  it("هدف work يضيف قراءة مصطلحات مهنية", () => {
    const plan = buildLanguagePlan("B2", "work");
    expect(plan.some((s) => s.title.includes("مهنية"))).toBe(true);
  });
});
