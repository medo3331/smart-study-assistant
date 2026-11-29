// lib/lesson/lesson-progress.ts
//
// حسابات محلية نقية لتجربة الدرس (جولة Lesson Experience Redesign):
//   • lessonProgressPercent — نسبة تقدم الدرس من مصادر محلية فقط
//     (شرائح «فهمتها» + أسئلة الأقسام + إكمال الدرس) — بدون أي endpoint.
//   • estimateLessonMinutes — تقدير وقت بسيط من عدد الشرائح/الأقسام.
//   • suggestJourneyStep — «الخطوة المقترحة» في مخطط الرحلة.
//
// كل الدوال نقية (بدون DOM/شبكة) — متاخدة في __tests__/lesson-progress.test.ts.

/** معرّفات خطوات رحلة الدرس (نفس ترتيب الرحلة المعروض للطالب). */
export type JourneyStepId = "start" | "learn" | "notes" | "practice" | "finish";

export type LessonProgressInput = {
  /** إجمالي شرائح المادة المرفوعة (0 = مفيش مادة — المصدر يتجاهل). */
  unitsTotal: number;
  /** عدد الشرائح المعلَّمة «فهمتها». */
  unitsDone: number;
  /** إجمالي أسئلة الأقسام المولَّدة (0 = مفيش checkpoints — المصدر يتجاهل). */
  checkpointsTotal: number;
  /** عدد إجابات أسئلة الأقسام الصحيحة. */
  checkpointsCorrect: number;
  /** هل الدرس مسجَّل كمكتمل (lesson_content.completion). */
  completed: boolean;
};

/** أوزان المصادر — المصدر غير المتاح وزنه يتوزع على الباقي (نسبة صادقة). */
const WEIGHT_UNITS = 0.5;
const WEIGHT_CHECKPOINTS = 0.3;
const WEIGHT_COMPLETION = 0.2;

/** نسبة تقدم الدرس 0–100 — من مصادر محلية فقط، مقصوصة ومحمية من القيم التالفة. */
export function lessonProgressPercent(input: LessonProgressInput): number {
  const unitsTotal = Math.max(0, Math.floor(input.unitsTotal));
  const unitsDone = clamp(Math.floor(input.unitsDone), 0, unitsTotal);
  const checkpointsTotal = Math.max(0, Math.floor(input.checkpointsTotal));
  const checkpointsCorrect = clamp(Math.floor(input.checkpointsCorrect), 0, checkpointsTotal);

  let sum = 0;
  let weights = 0;
  if (unitsTotal > 0) {
    sum += WEIGHT_UNITS * (unitsDone / unitsTotal);
    weights += WEIGHT_UNITS;
  }
  if (checkpointsTotal > 0) {
    sum += WEIGHT_CHECKPOINTS * (checkpointsCorrect / checkpointsTotal);
    weights += WEIGHT_CHECKPOINTS;
  }
  if (input.completed) {
    sum += WEIGHT_COMPLETION;
    weights += WEIGHT_COMPLETION;
  }
  if (weights === 0) return 0;
  return Math.round((sum / weights) * 100);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max);
}

/** حدود تقدير وقت الدرس (دقايق) — تقدير بسيط للعرض فقط. */
const ESTIMATE_MIN_MINUTES = 10;
const ESTIMATE_MAX_MINUTES = 90;
const MINUTES_PER_UNIT = 2;
const MINUTES_PER_SECTION = 3;

/** تقدير الوقت المتوقع للدرس — من عدد الشرائح والأقسام (حساب محلي بدون AI). */
export function estimateLessonMinutes(input: { unitsTotal: number; sectionsCount: number }): number {
  const units = Math.max(0, Math.floor(input.unitsTotal));
  const sections = Math.max(0, Math.floor(input.sectionsCount));
  const raw = units * MINUTES_PER_UNIT + sections * MINUTES_PER_SECTION;
  const capped = clamp(raw, ESTIMATE_MIN_MINUTES, ESTIMATE_MAX_MINUTES);
  // تقريب لأقرب 5 — أرقام أهدأ للطالب.
  return Math.round(capped / 5) * 5;
}

/**
 * «الخطوة المقترحة» في مخطط الرحلة — من نفس مصادر التقدم المحلية:
 *   مكتمل ⇒ أنهِ الدرس (مراجعة) · مفيش بداية ⇒ ابدأ الدرس
 *   · فهم مش مكتمل ⇒ افهم · الفهم مكتمل ⇒ اختبر فهمك.
 * (خطوة النوتة مش بتترشَّح — مش بنعرف إن الطالب كتب ولا لأ بصدق.)
 */
export function suggestJourneyStep(input: LessonProgressInput): JourneyStepId {
  if (input.completed) return "finish";
  const hasUnits = input.unitsTotal > 0;
  const hasCheckpoints = input.checkpointsTotal > 0;
  const unitsDone = hasUnits ? clamp(Math.floor(input.unitsDone), 0, input.unitsTotal) : 0;
  const checkpointsCorrect = hasCheckpoints ? clamp(Math.floor(input.checkpointsCorrect), 0, input.checkpointsTotal) : 0;

  const unitsComplete = !hasUnits || unitsDone >= input.unitsTotal;
  const checkpointsComplete = !hasCheckpoints || checkpointsCorrect >= input.checkpointsTotal;

  if (unitsDone === 0 && checkpointsCorrect === 0) return "start";
  if (hasUnits && !unitsComplete) return "learn";
  // الفهم اكتمل: لو فيه أسئلة أقسام متولدة مش متجاوبة — اختبر فهمك.
  if (hasCheckpoints && checkpointsCorrect === 0) return "practice";
  if (unitsComplete && checkpointsComplete) return "practice";
  // بدون مادة: أسئلة الأقسام هي مصدر التقدم الوحيد — أي إجابة ⇒ اختبر فهمك.
  if (!hasUnits && hasCheckpoints) return "practice";
  return "learn";
}
