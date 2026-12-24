// lib/language-academy/__tests__/progress.test.ts
//
// Phase 5 — اختبارات تقدم المهارات: لا أرقام مخترَعة، بيانات حقيقية فقط.

import { describe, expect, it } from "vitest";
import {
  aggregateEvidencedSkillProgress,
  buildLanguageSkillProgress,
  vocabProgressFromCards,
  writingProgressFromAttempts,
} from "../progress";

describe("aggregateEvidencedSkillProgress — من user_weaknesses حقيقية", () => {
  it("تجمع الصفوف ببادئة المهارة وتحسب النسبة منAttempts/correct الحقيقية", () => {
    const rows = [
      { topic_name: "grammar:present-simple", attempts: 4, correct: 3 },
      { topic_name: "grammar:to-be", attempts: 2, correct: 1 },
      { topic_name: "reading:daily-routine", attempts: 2, correct: 2 },
      { topic_name: "variables", attempts: 10, correct: 8 }, // موضوع برمجة — يتجاهله
    ];
    const progress = aggregateEvidencedSkillProgress(rows);
    const grammar = progress.find((p) => p.skill === "grammar")!;
    expect(grammar.attempts).toBe(6);
    expect(grammar.correct).toBe(4);
    expect(grammar.percent).toBe(Math.round((4 / 6) * 100));
    const reading = progress.find((p) => p.skill === "reading")!;
    expect(reading.percent).toBe(100);
  });

  it("مهارة بلا صفوف ⇒ attempts 0 ونسبة null (لا تخمين)", () => {
    const progress = aggregateEvidencedSkillProgress([]);
    for (const p of progress) {
      expect(p.attempts).toBe(0);
      expect(p.percent).toBeNull();
      expect(p.band).toBe("unknown");
    }
  });

  it("correct أكبر من attempts يُقصّ (قيد القاعدة)", () => {
    const progress = aggregateEvidencedSkillProgress([
      { topic_name: "speaking:drill", attempts: 2, correct: 5 },
    ]);
    const speaking = progress.find((p) => p.skill === "speaking")!;
    expect(speaking.correct).toBe(2);
    expect(speaking.percent).toBe(100);
  });
});

describe("vocabProgressFromCards — من نفس مجموعة الكروت الحقيقية", () => {
  it("يحسب mastered (صندوق ≥ 4) و learning (1..3) ونسبة حقيقية", () => {
    const result = vocabProgressFromCards([{ box: 5 }, { box: 4 }, { box: 2 }, { box: 1 }]);
    expect(result.total).toBe(4);
    expect(result.mastered).toBe(2);
    expect(result.learning).toBe(2);
    expect(result.fresh).toBe(0);
    expect(result.percent).toBe(50);
  });

  it("بلا كروت ⇒ percent null", () => {
    const result = vocabProgressFromCards([]);
    expect(result.total).toBe(0);
    expect(result.percent).toBeNull();
    expect(result.band).toBe("unknown");
  });

  it("total = عدد الكروت في المجموعة نفسها (نفس denominator للواجهة)", () => {
    // نفس مجموعة كروت level: 6 كروت، كارت واحد متقن ⇒ percent من 6 مش من المستحق
    const result = vocabProgressFromCards([{ box: 5 }, {}, {}, {}, {}, {}]);
    expect(result.total).toBe(6);
    expect(result.mastered).toBe(1);
    expect(result.fresh).toBe(5);
    expect(result.percent).toBe(Math.round((1 / 6) * 100));
  });

  it("صفوف تالفة/بلا حالة ⇒ كروت جديدة داخل total لكنها مش متقنة", () => {
    const result = vocabProgressFromCards([{ box: 0 }, { box: 9 }, { box: "x" as unknown as number }, {}]);
    expect(result.total).toBe(4);
    expect(result.mastered).toBe(0);
    expect(result.learning).toBe(0);
    expect(result.fresh).toBe(4);
    expect(result.percent).toBe(0);
  });
});

describe("writingProgressFromAttempts — كتابة بلا درجة حتمية", () => {
  it("يعرض عدد التصحيحات الحقيقي ونسبة null دائمًا", () => {
    const result = writingProgressFromAttempts([{ measured: false }, { measured: false }, { measured: true }]);
    expect(result.attempts).toBe(2); // غير المقيسة فقط
    expect(result.correct).toBeNull();
    expect(result.percent).toBeNull();
    expect(result.band).toBe("unknown");
  });
});

describe("buildLanguageSkillProgress — قائمة كاملة", () => {
  it("ترجع كل المهارات الست بترتيب ثابت", () => {
    const all = buildLanguageSkillProgress({
      weaknessRows: [],
      vocabCards: [],
      writingAttempts: [],
    });
    expect(all.map((p) => p.skill)).toEqual([
      "grammar",
      "reading",
      "listening",
      "speaking",
      "vocabulary",
      "writing",
    ]);
  });

  it("تقدم المفردات uses نفس مجموعة الكروت (same denominator كالـواجهة)", () => {
    const all = buildLanguageSkillProgress({
      weaknessRows: [],
      vocabCards: [{ box: 4 }, {}, {}], // 3 كروت في مجموعة المستوى، واحد متقن
      writingAttempts: [],
    });
    const vocab = all.find((p) => p.skill === "vocabulary")!;
    expect(vocab.attempts).toBe(3); // total = كل كروت المجموعة
    expect(vocab.correct).toBe(1);
    expect(vocab.percent).toBe(Math.round((1 / 3) * 100));
  });
});
