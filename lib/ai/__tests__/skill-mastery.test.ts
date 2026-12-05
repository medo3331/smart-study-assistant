import { describe, expect, it } from "vitest";

import {
  aggregateAllSkills,
  aggregateSkillMastery,
  buildTrainingLadder,
  classifyMasteryBand,
  detectSkillGaps,
  masteryToPercent,
  planStepKindForBand,
  SKILL_CHALLENGE_CREDIT_COST,
  SKILL_EVIDENCE_TYPES,
  SKILL_MASTERY_BANDS,
  suggestedDifficulty,
  type SkillEvidenceRow,
} from "@/lib/ai/skill-mastery";
import { updateTopicMastery } from "@/lib/diagnostic-mastery";
import {
  getAdaptiveStats,
  isUnderstoodMessage,
  recordAdaptiveOutcome,
  resetAdaptiveStats,
} from "@/lib/ai/understanding";

function evidence(partial: Partial<SkillEvidenceRow> & { topic: string }): SkillEvidenceRow {
  return {
    evidenceType: "diagnostic",
    subjectId: null,
    domain: null,
    attempts: 4,
    correct: 2,
    difficulty: null,
    ...partial,
  };
}

/* -------------------------------------------------------------------------- */
/* التجميع التراكمي — إعادة استخدام updateTopicMastery                          */
/* -------------------------------------------------------------------------- */

describe("aggregateSkillMastery", () => {
  it("يجمع الأدلة evidence-weighted بنفس صيغة updateTopicMastery حرفيًا", () => {
    const rows = [
      evidence({ topic: "التكامل", attempts: 10, correct: 3 }),
      evidence({ topic: "التكامل", evidenceType: "exam", attempts: 2, correct: 2 }),
    ];

    const state = aggregateSkillMastery(rows)!;

    // المرجع: طي updateTopicMastery يدويًا على نفس الأدلة.
    const manual = updateTopicMastery(
      updateTopicMastery(null, { topic: "التكامل", total: 10, correct: 3, accuracy: 0.3 }),
      { topic: "التكامل", total: 2, correct: 2, accuracy: 1 },
    );

    expect(state.mastery).toBe(manual.mastery);
    expect(state.attempts).toBe(12);
    expect(state.correct).toBe(5);
    expect(state.mastery).toBeCloseTo(5 / 12, 12);
    expect(state.evidenceCount).toBe(2);
    expect(state.byType).toEqual({ diagnostic: 1, exam: 1 });
  });

  it("حتمي: نفس المدخلات ⇒ نفس المخرجات (قاعدة الطبقة النقية)", () => {
    const rows = [
      evidence({ topic: "Subnetting", attempts: 5, correct: 1, subjectId: "s1" }),
      evidence({ topic: "Subnetting", evidenceType: "lesson_quiz", attempts: 5, correct: 4 }),
    ];
    const a = aggregateSkillMastery(rows);
    const b = aggregateSkillMastery([...rows]);
    expect(a).toEqual(b);
    expect(a).not.toBe(b); // نسخة جديدة كل مرة — لا حالة مشتركة
  });

  it("idempotent بالمنطق النقي: إعادة التجميع من نفس الأدلة لا تغيّر شيئًا", () => {
    const rows = [evidence({ topic: "شبكات", attempts: 8, correct: 6 })];
    const once = aggregateSkillMastery(rows)!;
    const twice = aggregateSkillMastery(rows)!;
    expect(twice).toEqual(once);
    // أدلة صفرية المحاولات لا تساهم (لا دليل بلا أداء) — إعادة بناء no-op.
    const withZero = aggregateSkillMastery([
      ...rows,
      evidence({ topic: "شبكات", attempts: 0, correct: 0 }),
    ])!;
    expect(withZero.attempts).toBe(once.attempts);
    expect(withZero.correct).toBe(once.correct);
  });

  it("بلا أدلة حقيقية ⇒ null (لا افتراض إتقان من فراغ)", () => {
    expect(aggregateSkillMastery([])).toBeNull();
    expect(aggregateSkillMastery([evidence({ topic: "x", attempts: 0, correct: 0 })])).toBeNull();
  });
});

describe("aggregateAllSkills", () => {
  it("يجمع حسب (مادة، موضوع) بنفس مفتاح user_weaknesses_unique_scope ويرتب حتميًا", () => {
    // مفتاح القاعدة: lower(topic_name) فقط — لا يقشّر «ال» التعريف
    // (المشتقات ≠ المشتقّات كمواضيع مختلفة في user_weaknesses أيضًا).
    const states = aggregateAllSkills([
      evidence({ topic: "مشتقات", attempts: 4, correct: 4 }),
      evidence({ topic: "مشتقات ", attempts: 2, correct: 0 }), // trim + lower يجمعان معًا
      evidence({ topic: "بنوك بيانات", subjectId: "s2", attempts: 3, correct: 1 }),
    ]);
    expect(states.map((s) => s.topic)).toEqual(["بنوك بيانات", "مشتقات"]);
    const merged = states.find((s) => s.topic === "مشتقات")!;
    expect(merged.attempts).toBe(6);
    expect(merged.correct).toBe(4);
  });
});

/* -------------------------------------------------------------------------- */
/* النطاقات — الحدود المثبتة                                                   */
/* -------------------------------------------------------------------------- */

describe("classifyMasteryBand", () => {
  it("حدود النطاقات: <50 أساس / 50-<60 ضعيف / 60-<75 تعزيز / ≥75 تحدٍّ", () => {
    expect(classifyMasteryBand(0)).toBe("basics");
    expect(classifyMasteryBand(0.499)).toBe("basics");
    expect(classifyMasteryBand(0.5)).toBe("weak");
    expect(classifyMasteryBand(0.599)).toBe("weak");
    expect(classifyMasteryBand(0.6)).toBe("reinforce");
    expect(classifyMasteryBand(0.749)).toBe("reinforce");
    expect(classifyMasteryBand(0.75)).toBe("challenge");
    expect(classifyMasteryBand(1)).toBe("challenge");
  });

  it("نطاق 0-100 الاحتياطي وغير المنتهية ⇒ unknown", () => {
    expect(classifyMasteryBand(80)).toBe("challenge"); // 0-100 احتياطًا
    expect(classifyMasteryBand(null)).toBe("unknown");
    expect(classifyMasteryBand(undefined)).toBe("unknown");
    expect(classifyMasteryBand(NaN)).toBe("unknown");
  });

  it("الثوابت مطابقة للحدود المثبتة في الكود القائم", () => {
    expect(SKILL_MASTERY_BANDS.basicsBelow).toBe(50); // MASTERY_DIRECTIVE_THRESHOLD
    expect(SKILL_MASTERY_BANDS.weakBelow).toBe(60); // WEAK_THRESHOLD × 100
    expect(masteryToPercent(0.6)).toBeCloseTo(60, 10);
  });

  it("أنواع الأدلة مغلقة ومطابقة لـ CHECK في db/161 — ولا نوع «فهم» إطلاقًا", () => {
    expect([...SKILL_EVIDENCE_TYPES].sort()).toEqual(
      ["chat_quiz", "coding_exercise", "diagnostic", "exam", "lesson_quiz"].sort(),
    );
    const joined = SKILL_EVIDENCE_TYPES.join("|");
    expect(joined).not.toMatch(/underst|فهم/);
  });
});

/* -------------------------------------------------------------------------- */
/* كشف الفجوات وخطة التدريب                                                    */
/* -------------------------------------------------------------------------- */

describe("detectSkillGaps", () => {
  it("يكتشف الفجوة ويربطها بما تعطّل بعدها (أساس: أدلة قوية لاحقة)", () => {
    const gaps = detectSkillGaps([
      aggregateSkillMastery([evidence({ topic: "loops", attempts: 10, correct: 2 })])!, // basics
      aggregateSkillMastery([evidence({ topic: "functions", attempts: 10, correct: 9 })])!, // challenge
    ]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({
      topic: "loops",
      band: "basics",
      blocksLaterEvidence: true,
      laterTopicsWithEvidence: ["functions"],
    });
  });

  it("موضوع قوي ليس فجوة، وموضوع ضعيف بلا ما بعده فجوة غير حاجبة", () => {
    const gaps = detectSkillGaps([
      aggregateSkillMastery([evidence({ topic: "a-strong", attempts: 10, correct: 8 })])!,
      aggregateSkillMastery([evidence({ topic: "b-weak", attempts: 10, correct: 5 })])!,
    ]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].topic).toBe("b-weak");
    expect(gaps[0].blocksLaterEvidence).toBe(false);
  });

  it("فارغ ⇒ لا فجوات", () => {
    expect(detectSkillGaps([])).toEqual([]);
  });
});

describe("buildTrainingLadder", () => {
  it("الأضعف أولًا: أساس ← ضعيف ← تعزيز ← تحدٍّ، والحسم بالاسم عند التعادل", () => {
    const ladder = buildTrainingLadder([
      aggregateSkillMastery([evidence({ topic: "z-challenge", attempts: 10, correct: 9 })])!,
      aggregateSkillMastery([evidence({ topic: "b-weak", attempts: 10, correct: 5 })])!,
      aggregateSkillMastery([evidence({ topic: "a-weak", attempts: 10, correct: 5 })])!,
      aggregateSkillMastery([evidence({ topic: "m-basics", attempts: 10, correct: 1 })])!,
      aggregateSkillMastery([evidence({ topic: "k-reinforce", attempts: 10, correct: 7 })])!,
    ]);
    expect(ladder.map((s) => s.topic)).toEqual([
      "m-basics",
      "a-weak",
      "b-weak",
      "k-reinforce",
      "z-challenge",
    ]);
    expect(ladder.map((s) => s.kind)).toEqual(["lesson", "review", "review", "practice", "quiz"]);
  });

  it("unknown لا يدخل الخطة (سلوك آمن: null ⇒ لا شيء)", () => {
    expect(planStepKindForBand("unknown")).toBeNull();
    const ladder = buildTrainingLadder([
      { topic: "x", subjectId: null, domain: null, mastery: 0, attempts: 0, correct: 0, evidenceCount: 0, byType: {}, band: "unknown" },
    ]);
    expect(ladder).toEqual([]);
  });
});

describe("suggestedDifficulty", () => {
  it("تدرج التحدي داخل حدود 1..5 وبلا قيمة أخيرة ⇒ null", () => {
    expect(suggestedDifficulty("challenge", 4)).toBe(5);
    expect(suggestedDifficulty("challenge", 5)).toBe(5);
    expect(suggestedDifficulty("reinforce", 3)).toBe(3);
    expect(suggestedDifficulty("weak", 3)).toBe(2);
    expect(suggestedDifficulty("basics", 1)).toBe(1);
    expect(suggestedDifficulty("challenge", null)).toBeNull();
    expect(suggestedDifficulty("unknown", 3)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* العدادات المجمعة (S5) — أرقام ومعرفات فقط، بلا أي بيانات شخصية              */
/* -------------------------------------------------------------------------- */

describe("AdaptiveStats — حقول الإتقان والأدلة المجمعة", () => {
  it("يوزع النطاقات وأنواع الأدلة ويقيم نسخًا لا مراجع", () => {
    resetAdaptiveStats();
    recordAdaptiveOutcome({
      domain: "math",
      domainSource: "message_signals",
      levelDirective: true,
      feedbackDirective: false,
      masteryBand: "basics",
      evidenceType: "lesson_quiz",
    });
    recordAdaptiveOutcome({
      domain: null,
      domainSource: "none",
      levelDirective: false,
      feedbackDirective: true,
      masteryBand: "basics",
      evidenceType: "exam",
    });

    const stats = getAdaptiveStats();
    expect(stats.masteryBandCounts).toEqual({ basics: 2 });
    expect(stats.evidenceByType).toEqual({ lesson_quiz: 1, exam: 1 });
    expect(stats.total).toBe(2);

    // نسخ مستقلة — تعديل النسخة لا يفسد الداخلية.
    stats.masteryBandCounts.basics = 99;
    expect(getAdaptiveStats().masteryBandCounts.basics).toBe(2);
    resetAdaptiveStats();
    expect(getAdaptiveStats().masteryBandCounts).toEqual({});
    expect(getAdaptiveStats().evidenceByType).toEqual({});
  });

  it("لا محتوى حر في العدادات: المفاتيح معرفات محصورة فقط، والقيم أرقام", () => {
    resetAdaptiveStats();
    recordAdaptiveOutcome({
      domain: null,
      domainSource: "none",
      levelDirective: false,
      feedbackDirective: false,
      // قيم شبيهة بمحتوى المستخدم — يجب أن تُرفض كلها.
      masteryBand: "ضعيف جدًا في المشتقات!!!",
      evidenceType: "LEAKED_USER_TEXT with spaces",
    });
    recordAdaptiveOutcome({
      domain: null,
      domainSource: "none",
      levelDirective: false,
      feedbackDirective: false,
      masteryBand: "weak",
      evidenceType: "coding_exercise",
    });

    const stats = getAdaptiveStats();
    for (const key of Object.keys(stats.masteryBandCounts)) {
      expect(key).toMatch(/^[a-z_-]{1,20}$/);
      expect(typeof stats.masteryBandCounts[key]).toBe("number");
    }
    for (const key of Object.keys(stats.evidenceByType)) {
      expect(key).toMatch(/^[a-z_]{1,24}$/);
      expect(typeof stats.evidenceByType[key]).toBe("number");
    }
    expect(stats.masteryBandCounts).toEqual({ weak: 1 });
    expect(stats.evidenceByType).toEqual({ coding_exercise: 1 });
    resetAdaptiveStats();
  });
});

/* -------------------------------------------------------------------------- */
/* «فهمت» ليس دليلًا — استمرار قرار isUnderstoodMessage في Phase 9              */
/* -------------------------------------------------------------------------- */

describe("قرار الفهم ≠ الإتقان يبقى قائمًا", () => {
  it("«فهمت» تأكيد (وليس دليلًا)، والنفي مستثنى كما هو", () => {
    expect(isUnderstoodMessage("فهمت")).toBe(true);
    expect(isUnderstoodMessage("ما فهمتش")).toBe(false);
    expect(isUnderstoodMessage("مش فاهم")).toBe(false);
  });

  it("لا مسار من الرسائل إلى الأدلة: الدليل أداء مقيس فقط — صفر محاولات ⇒ لا دليل", () => {
    // المحاولة الوحيدة لتوليد دليل هي نتائج مصححة (attempts/correct). لا يوجد
    // أي دالة في skill-mastery تأخذ نص رسالة، ولا نوع دليل للفهم.
    expect(aggregateSkillMastery([evidence({ topic: "x", attempts: 0, correct: 0 })])).toBeNull();
    expect(SKILL_EVIDENCE_TYPES.some((t) => /underst|فهم/.test(t))).toBe(false);
  });

  it("ثوابت التكلفة توثيقية فقط — لا خصم هنا (الأنماط في ai-credit-guard لاحقًا)", () => {
    expect(SKILL_CHALLENGE_CREDIT_COST).toBeGreaterThan(0);
    expect(Number.isInteger(SKILL_CHALLENGE_CREDIT_COST)).toBe(true);
  });
});
