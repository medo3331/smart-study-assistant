// lib/lesson/completion.ts
//
// 🏁 إكمال الدرس (رحلة الدرس — محطة 3) — العقد النقي المخزَّن.
//
// التخزين: `lesson_content.completion` jsonb (migration additive واحدة:
// db/137-lesson-completion.sql — الرقم 136 متاخد بـ db/136-magic-style.sql
// بنفس سابقة db/119 اللي اتحرّك من 48):
//   { kind: "quiz" | "plain", completedAt: ISO, quizAttemptId?, score? }
//
// القواعد المقفولة:
//   • التسجيل عبر action: "complete_lesson" جوه /api/lesson-content الموجود
//     (ممنوع endpoint جديد) — ومنع التكرار على مستوى الـ action: لو فيه
//     completion مخزَّنة وصالحة بيرجّعها كما هي (cached) بدون كتابة جديدة.
//   • ممنوع كوينز إضافية للإكمال — كوينز الكويز نفسها محمية بالفهرس الفريد
//     (user_id, source, ref_id) والسقف اليومي زي ما هما.
//   • الإكمال «بدون جوائز» (plain) بيتسجّل هنا فقط — من غير XP ولا كوينز.
//
// الملف **نقي** (pure) — قابل للاختبار مباشرة بـ vitest.

/** نوع الإكمال: كويز ناجح (مكافأته من مسار الكويز نفسه) أو إنهاء بدون جوائز. */
export type LessonCompletionKind = "quiz" | "plain";

/** الشكل المخزَّن في `lesson_content.completion` jsonb. */
export type LessonCompletion = {
  kind: LessonCompletionKind;
  /** توقيت الإكمال (ISO). */
  completedAt: string;
  /** معرّف محاولة الكويز الناجحة — للنوع quiz فقط (اختياري تحمّلًا للسجلات القديمة). */
  quizAttemptId?: string;
  /** درجة الكويز (عدد الإجابات الصحيحة) — للنوع quiz فقط. */
  score?: number;
};

/** بداية ISO صالحة (سنة-شهر-يوم T ساعة:دقيقة …) — بصدق بدون parse غلط. */
const ISO_HEAD_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** قراءة الإكمال المخزَّن — best-effort: أي شكل تالف ⇒ null (زي باقي عقود lesson). */
export function readLessonCompletion(raw: unknown): LessonCompletion | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.kind !== "quiz" && record.kind !== "plain") return null;
  const completedAt =
    typeof record.completedAt === "string" && ISO_HEAD_PATTERN.test(record.completedAt)
      ? record.completedAt
      : null;
  if (!completedAt) return null;

  const completion: LessonCompletion = { kind: record.kind, completedAt };
  if (typeof record.quizAttemptId === "string" && UUID_PATTERN.test(record.quizAttemptId)) {
    completion.quizAttemptId = record.quizAttemptId;
  }
  if (typeof record.score === "number" && Number.isFinite(record.score) && record.score >= 0) {
    completion.score = Math.floor(record.score);
  }
  return completion;
}

/** إكمال بعد نجاح الكويز — attemptId/score اختياريان (الكلاينت ممكن ما يجمعهمش). */
export function buildQuizCompletion(quizAttemptId: string | null, score: number | null): LessonCompletion {
  const completion: LessonCompletion = { kind: "quiz", completedAt: new Date().toISOString() };
  if (quizAttemptId && UUID_PATTERN.test(quizAttemptId)) completion.quizAttemptId = quizAttemptId;
  if (typeof score === "number" && Number.isFinite(score) && score >= 0) completion.score = Math.floor(score);
  return completion;
}

/** إكمال بدون جوائز — تسجيل بسيط بتاريخ اليوم. */
export function buildPlainCompletion(): LessonCompletion {
  return { kind: "plain", completedAt: new Date().toISOString() };
}
