import { describe, expect, it } from "vitest";

import {
  buildPlainCompletion,
  buildQuizCompletion,
  readLessonCompletion,
  type LessonCompletion,
} from "@/lib/lesson/completion";

/* ════════════════════════════════════════════════════════════════════
   عقد إكمال الدرس (رحلة الدرس — محطة 3):
   شكل `lesson_content.completion` jsonb + صرامة القراءة (best-effort)
   + منع التكرار على مستوى الـ action (السيرفر بيرجّع المخزَّنة cached —
   بنحاكيه هنا بجولة JSON roundtrip: نفس الشكل بيتقري زي ما اتنفذ).
   ════════════════════════════════════════════════════════════════════ */

const NOW_ISO = "2026-12-15T10:30:00.000Z";
const ATTEMPT_ID = "9f1c3a2e-4b5d-4c6a-8e7f-1a2b3c4d5e6f";

describe("readLessonCompletion — قراءة الشكل المخزَّن", () => {
  it("يقرأ إكمال كويز كامل (kind + completedAt + quizAttemptId + score)", () => {
    const completion = readLessonCompletion({
      kind: "quiz",
      completedAt: NOW_ISO,
      quizAttemptId: ATTEMPT_ID,
      score: 3,
    });
    expect(completion).toEqual({
      kind: "quiz",
      completedAt: NOW_ISO,
      quizAttemptId: ATTEMPT_ID,
      score: 3,
    });
  });

  it("يقرأ إكمال بدون جوائز بالحقول الإلزامية فقط", () => {
    expect(readLessonCompletion({ kind: "plain", completedAt: NOW_ISO })).toEqual({
      kind: "plain",
      completedAt: NOW_ISO,
    });
  });

  it("يرفض: null · غير كائن · مصفوفة · kind غير معروف · تاريخ ناقص", () => {
    expect(readLessonCompletion(null)).toBeNull();
    expect(readLessonCompletion(undefined)).toBeNull();
    expect(readLessonCompletion("quiz")).toBeNull();
    expect(readLessonCompletion([])).toBeNull();
    expect(readLessonCompletion({ kind: "other", completedAt: NOW_ISO })).toBeNull();
    expect(readLessonCompletion({ kind: "quiz", completedAt: "امبارح" })).toBeNull();
    expect(readLessonCompletion({ kind: "quiz" })).toBeNull();
  });

  it("يتسامح مع quizAttemptId غير صالح — يشيله بدل ما يرفض الإكمال كله", () => {
    const completion = readLessonCompletion({
      kind: "quiz",
      completedAt: NOW_ISO,
      quizAttemptId: "not-a-uuid",
      score: 2,
    });
    expect(completion).toEqual({ kind: "quiz", completedAt: NOW_ISO, score: 2 });
  });

  it("يرفض درجة سالبة أو غير رقمية", () => {
    const negative = readLessonCompletion({ kind: "quiz", completedAt: NOW_ISO, score: -1 });
    expect(negative?.score).toBeUndefined();
    const junk = readLessonCompletion({ kind: "quiz", completedAt: NOW_ISO, score: "3" });
    expect(junk?.score).toBeUndefined();
  });
});

describe("بناء الإكمال — buildQuizCompletion / buildPlainCompletion", () => {
  it("كويز ناجح: النوع quiz + معرّف المحاولة + الدرجة + توقيت ISO", () => {
    const completion = buildQuizCompletion(ATTEMPT_ID, 4);
    expect(completion.kind).toBe("quiz");
    expect(completion.quizAttemptId).toBe(ATTEMPT_ID);
    expect(completion.score).toBe(4);
    expect(() => new Date(completion.completedAt).toISOString()).not.toThrow();
  });

  it("كويز بدون معرّف محاولة (كلاينت قديم) — يبقى إكمال صالح بدون الحقل", () => {
    const completion = buildQuizCompletion(null, null);
    expect(completion).toMatchObject({ kind: "quiz" });
    expect(completion.quizAttemptId).toBeUndefined();
    expect(completion.score).toBeUndefined();
  });

  it("بدون جوائز: النوع plain والتوقيت فقط", () => {
    const completion = buildPlainCompletion();
    expect(completion).toEqual({ kind: "plain", completedAt: completion.completedAt });
    expect(Object.keys(completion).sort()).toEqual(["completedAt", "kind"]);
  });
});

describe("منع التكرار — الشكل المخزَّن بيتقري كما هو (سلوك cached في الـ action)", () => {
  it("JSON roundtrip: الإكمال المخزَّن يرجّع نفس القيم — مش إكمال جديد", () => {
    const stored = buildQuizCompletion(ATTEMPT_ID, 3) as unknown as Record<string, unknown>;
    const fromDb = JSON.parse(JSON.stringify(stored)) as unknown;
    const completion = readLessonCompletion(fromDb);
    expect(completion).toEqual({ kind: "quiz", completedAt: stored.completedAt, quizAttemptId: ATTEMPT_ID, score: 3 });
  });

  it("إكمال plain موجود على السيرفر ⇒ الـ action يرجّعه كما هو (نحاكي الـ cached)", () => {
    const stored: LessonCompletion = buildPlainCompletion();
    // سلوك complete_lesson: existing = readLessonCompletion(row.completion) —
    // لو صالحة بترجع فورًا قبل أي كتابة، فنفس الكائن بيفضل هو الإكمال الوحيد.
    const existing = readLessonCompletion(stored);
    expect(existing).toEqual(stored);
  });
});
