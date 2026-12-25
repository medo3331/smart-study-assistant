import { describe, expect, it } from "vitest";

import {
  applyQuizCountMultiplier,
  learningStrategy,
} from "../adaptive-learning";

describe("learningStrategy", () => {
  it("مفيش قياسات ⇒ محاولة أولى قياسية بلا ادعاء مستوى", () => {
    const s = learningStrategy([]);
    expect(s.mode).toBe("first_attempt");
    expect(s.promptHint).toBe("");
    expect(s.quizCountMultiplier).toBe(1);
    expect(s.explainStyle).toBeNull();
    expect(s.message).toBe("");
  });

  it("قياسات غير رقمية تُتجاهل كأنها لا وجود", () => {
    expect(learningStrategy([NaN, Infinity, -5] as unknown as number[]).mode).toBe("first_attempt");
  });

  it("آخر قياس أقل من 40 ⇒ from_scratch بشرح أبسط وعدد مضخّم", () => {
    const s = learningStrategy([35]);
    expect(s.mode).toBe("from_scratch");
    expect(s.explainStyle).toBe("simpler");
    expect(s.quizCountMultiplier).toBe(1.5);
    expect(s.promptHint).toContain("الأساسيات");
  });

  it("فشلان متكرران ثم نجاح 61 ⇒ rebuild_basics (نفس منطق Phase 1)", () => {
    const s = learningStrategy([61, 45, 30]);
    expect(s.mode).toBe("rebuild_basics");
    expect(s.quizCountMultiplier).toBe(1.5);
  });

  it("آخر قياس 55 (أول فشل) ⇒ rebuild_basics", () => {
    expect(learningStrategy([55]).mode).toBe("rebuild_basics");
  });

  it("بدأ 90 ونزل 65 ⇒ retrieval_review — نسيان مش جهل", () => {
    const s = learningStrategy([65, 90]);
    expect(s.mode).toBe("retrieval_review");
    expect(s.quizCountMultiplier).toBe(1);
    expect(s.explainStyle).toBe("brief");
  });

  it("آخر قياس 60..79 ⇒ practice_examples", () => {
    const s = learningStrategy([70]);
    expect(s.mode).toBe("practice_examples");
    expect(s.quizCountMultiplier).toBe(1.25);
    expect(s.explainStyle).toBe("example");
  });

  it("آخر قياس ≥80 ⇒ harder_questions", () => {
    const s = learningStrategy([85]);
    expect(s.mode).toBe("harder_questions");
    expect(s.quizCountMultiplier).toBe(1);
    expect(s.promptHint).toContain("صعوبة");
  });

  it("الأحدث أولًا — 30 ثم 90 يعني النزول لـ from_scratch مش harder", () => {
    expect(learningStrategy([30, 90]).mode).toBe("from_scratch");
  });

  it("عتبات مخصّصة تُحترم", () => {
    expect(learningStrategy([55, 45], 50, 90).mode).toBe("practice_examples");
  });
});

describe("applyQuizCountMultiplier", () => {
  it("يضرب ويقرّب", () => {
    expect(applyQuizCountMultiplier(4, 1.5)).toBe(6);
    expect(applyQuizCountMultiplier(3, 1.25)).toBe(4);
  });

  it("يقص في الحدود 1..10", () => {
    expect(applyQuizCountMultiplier(8, 1.5)).toBe(10);
    expect(applyQuizCountMultiplier(1, 0)).toBe(1);
    expect(applyQuizCountMultiplier(2, NaN)).toBe(2);
  });
});
