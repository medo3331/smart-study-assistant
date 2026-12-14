/* ============================================================================
   ⚡ زنقة الفاينل — منطق العرض (pure، بلا React ولا Supabase)

   المدخلات: خطط نشطة (fetchSurvivalPlans) + تاريخ النهاردة.
   المخرجات: تصنيف خطورة كل مادة + ترتيبها + الجاهزية الإجمالية.

   القواعد الحاكمة:
   1. الجاهزية رقم **صادق**: نسبة الأيام المنجزة فقط — مفيش «درجة متوقعة»
      ولا وعود. التقرير يقول إنت عملت إيه، مش هتاخد كام.
   2. الخطورة من الوقت المتبقي فقط هنا — دمج نقاط الضعف من diagnostic
      جاي في مرحلة لاحقة (نفس مسار exam-plan-replanner).
   3. نفس درس exam-plans: التواريخ نصوص "YYYY-MM-DD" ومقارنات نصية.
   ========================================================================== */

import { diffDaysISO, type ExamPlan, type ExamPlanDay } from "./exam-plans";

/** مستوى الخطورة — نفس عتبات exam-plan-replanner (CRITICAL_DAYS_THRESHOLD=3). */
export type SurvivalRisk = "critical" | "pressure" | "normal";

export const CRITICAL_DAYS = 3;
export const PRESSURE_DAYS = 7;

export const RISK_LABEL: Record<SurvivalRisk, string> = {
  critical: "حرج",
  pressure: "ضغط",
  normal: "عادي",
};

export function survivalRisk(daysLeft: number): SurvivalRisk {
  if (daysLeft <= CRITICAL_DAYS) return "critical";
  if (daysLeft <= PRESSURE_DAYS) return "pressure";
  return "normal";
}

/** ملخص مادة واحدة في لوحة الزنقة. */
export interface SurvivalSubject {
  plan: ExamPlan;
  /** أيام حتى الامتحان (0 = النهاردة). */
  daysLeft: number;
  risk: SurvivalRisk;
  doneDays: number;
  totalDays: number;
  /** نسبة الإنجاز 0..100 — رقم صادق: الأيام المنجزة فقط. */
  progress: number;
  /** مهمة النهاردة: يوم النهاردة، وإلا أول يوم متأخر ما اتعملش. */
  todaysTask: ExamPlanDay | null;
  /** اليوم متأخر؟ (تاريخه فات وما اتعملش) */
  isLate: boolean;
  /** عدد محاضرات الخطة الكلية (من أيام content). */
  lectureCount: number;
}

/** قارئ مصادر اليوم — بيتستخدم في العد والإجماليات. */
function dayLectures(day: ExamPlanDay): string[] {
  return day.lectureIds;
}

export function toSurvivalSubject(plan: ExamPlan, today: string): SurvivalSubject {
  // نفس اتفاقية exam-plans: مقارنة نصية/Date.UTC — لا new Date على يوم بلا ساعة.
  const daysLeft = Math.max(0, diffDaysISO(today, plan.examDate));
  const totalDays = plan.days.length;
  const doneDays = plan.days.filter((d) => d.isDone).length;
  const todaysTask =
    plan.days.find((d) => d.studyDate === today) ??
    plan.days.filter((d) => !d.isDone && d.studyDate < today).pop() ??
    null;
  return {
    plan,
    daysLeft,
    risk: survivalRisk(daysLeft),
    doneDays,
    totalDays,
    progress: totalDays > 0 ? Math.round((doneDays / totalDays) * 100) : 0,
    todaysTask,
    isLate: todaysTask ? todaysTask.studyDate < today : false,
    lectureCount: plan.days.reduce((n, d) => n + dayLectures(d).length, 0),
  };
}

/** اللوحة كلها: مرتبة بالخطورة ثم قرب الامتحان (الأخطر فوق دايماً). */
export interface SurvivalOverview {
  subjects: SurvivalSubject[];
  /** أقرب امتحان — رأس العد الإجمالي. */
  nearest: SurvivalSubject | null;
  /** جاهزية صادقة: متوسط نسبة الإنجاز — null لو مفيش خطط. */
  readiness: number | null;
  /** محاضرات لسه مستنية في كل المواد. */
  totalLectures: number;
}

const RISK_ORDER: Record<SurvivalRisk, number> = { critical: 0, pressure: 1, normal: 2 };

export function survivalOverview(plans: ExamPlan[], today: string): SurvivalOverview {
  const subjects = plans
    .map((p) => toSurvivalSubject(p, today))
    .sort(
      (a, b) =>
        RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || a.daysLeft - b.daysLeft
    );
  const readiness =
    subjects.length > 0
      ? Math.round(subjects.reduce((s, x) => s + x.progress, 0) / subjects.length)
      : null;
  return {
    subjects,
    nearest: subjects.length > 0 ? subjects.reduce((a, b) => (a.daysLeft <= b.daysLeft ? a : b)) : null,
    readiness,
    totalLectures: subjects.reduce((s, x) => s + x.lectureCount, 0),
  };
}

/* ============================================================================
   📊 تقرير الجاهزية — قياسات التشخيص جنب تقدم الخطة
   ----------------------------------------------------------------------------
   القاعدة الحاكمة رقم ١ برضه: رقم صادق. تقدم الخطة = أيام منجزة (فوق).
   قياسات التشخيص (تشخيص AI / التشخيص الرسمي) بتتعرض **جنبها** كدليل
   مستوى مقاس — مش بتتخلط جوه رقم واحد مخترع. weak = آخر تشخيص < 60%.
   ========================================================================== */

/** مفتاح مقارنة أسماء المواد — نص حر في الخطط وفي جلسات التشخيص AI. */
export function normalizeSubjectKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export interface DiagnosticSignalRow {
  subjectName: string;
  /** 0..100 — من جلسة مكتملة. */
  scorePercentage: number | null;
}

export interface SubjectSignal {
  subject: string;
  /** آخر تشخيص مكتمل — null لو مفيش. */
  latest: number | null;
  /** متوسط كل التشخيصات المكتملة — null لو مفيش. */
  average: number | null;
  sessions: number;
  /** آخر قياس أقل من 60% ⇒ المادة محتاجة تدريب إضافي. */
  weak: boolean;
}

export const WEAK_THRESHOLD = 60;

/** مادة خطة واحدة → إشارة القياس بتاعتها (أحدث التشخيصات أولاً في rows). */
export function diagnosticSignals(
  rows: DiagnosticSignalRow[],
  planSubjects: string[]
): SubjectSignal[] {
  return planSubjects.map((subject) => {
    const key = normalizeSubjectKey(subject);
    const matched = rows.filter((r) => normalizeSubjectKey(r.subjectName) === key);
    const scores = matched
      .map((r) => r.scorePercentage)
      .filter((s): s is number => typeof s === "number" && Number.isFinite(s));
    const latest = scores.length > 0 ? scores[0] : null;
    return {
      subject,
      latest,
      average:
        scores.length > 0
          ? Math.round(scores.reduce((s, x) => s + x, 0) / scores.length)
          : null,
      sessions: matched.length,
      weak: latest !== null && latest < WEAK_THRESHOLD,
    };
  });
}

/** حكم صادق واحد لكل مادة — بدون وعود. */
export function signalVerdict(signal: SubjectSignal): string {
  if (signal.latest === null) return "مفيش قياس لسه — اعمل تشخيص يقيس مستواك الحقيقي.";
  if (signal.weak) return "آخر قياس تحت 60% — المادة محتاجة تدريب إضافي قبل الامتحان.";
  return "قياساتك كويسة — ثبّت المستوى بمراجعة سريعة.";
}

/* ============================================================================
   📝 إشارة اختبارات الدروس — من lesson_quiz_attempts (db/118)
   ----------------------------------------------------------------------------
   الاختبارات مربوطة بيوم خطة (day_id) فبتترجع لمادتها. رقم صادق:
   معدل النجاح من المحاولات المكتملة فقط — مفيش تقدير من محاولات ناقصة.
   ========================================================================== */

export interface LessonQuizRow {
  passed: boolean | null;
  dayId: string | null;
}

export interface LessonQuizSignal {
  /** محاولات مكتملة على أيام الخطة دي. */
  attempts: number;
  /** محاولات ناجحة (passed=true). */
  passed: number;
  /** نسبة النجاح 0..100 — null لو مفيش محاولات. */
  passRate: number | null;
}

export function lessonQuizSignal(
  rows: LessonQuizRow[],
  planDayIds: Set<string>
): LessonQuizSignal {
  const matched = rows.filter((r) => r.dayId !== null && planDayIds.has(r.dayId));
  const passed = matched.filter((r) => r.passed === true).length;
  return {
    attempts: matched.length,
    passed,
    passRate:
      matched.length > 0 ? Math.round((passed / matched.length) * 100) : null,
  };
}

/* ============================================================================
   🎯 محاضرات ضعيفة من تشخيص AI — ربط التشخيص بالخطة التلقائية
   ----------------------------------------------------------------------------
   كل سؤال في جلسة تشخيص AI مربوط بمحاضرة مصدره (source_lecture_id)،
   فالـbreakdown بيترجم لدقة لكل محاضرة. المحاضرة الضعيفة = دقتها تحت
   العتبة — وهي اللي الخطة هتقدّم أيامها تلقائيًا بعد التشخيص.
   ========================================================================== */

/** سؤال جلسة تشخيص AI — lectureId من ai_diagnostic_questions (سيرفر فقط). */
export interface AiQuestionRef {
  questionId: string;
  lectureId: string | null;
}

/** صف من breakdown التصحيح (أصلاً من submit_ai_diagnostic_answers). */
export interface AiBreakdownRow {
  question_id: string;
  is_correct: boolean;
}

/** محاضرة ضعيفة — accuracy كسر 0..1، الترتيب تصاعدي (الأضعف الأول). */
export interface WeakLecture {
  lectureId: string;
  accuracy: number;
}

/**
 * يحسب المحاضرات الضعيفة من نتيجة تشخيص AI.
 * أسئلة بدون محاضرة مصدر تتشال (مفيش إيه يتعلق بيها في الخطة).
 * مفيش أسئلة على محاضرة = مش هتظهر خالص (مفيش قياس ⇒ مش ضعف مُثبت).
 */
export function weakLecturesFromBreakdown(
  questions: AiQuestionRef[],
  breakdown: AiBreakdownRow[],
  thresholdPct: number = WEAK_THRESHOLD
): WeakLecture[] {
  const lectureByQuestion = new Map(
    questions
      .filter((q) => q.lectureId !== null)
      .map((q) => [q.questionId, q.lectureId as string])
  );
  const correct = new Map<string, number>();
  const total = new Map<string, number>();
  for (const row of breakdown) {
    const lectureId = lectureByQuestion.get(row.question_id);
    if (!lectureId) continue;
    total.set(lectureId, (total.get(lectureId) ?? 0) + 1);
    if (row.is_correct) correct.set(lectureId, (correct.get(lectureId) ?? 0) + 1);
  }
  const out: WeakLecture[] = [];
  for (const [lectureId, t] of total) {
    const accuracy = t > 0 ? (correct.get(lectureId) ?? 0) / t : 0;
    if (accuracy * 100 < thresholdPct) {
      out.push({ lectureId, accuracy });
    }
  }
  return out.sort((a, b) => a.accuracy - b.accuracy);
}

/* ============================================================================
   🧠 إتقان المحاضرة الموحّد — Phase 1: Adaptive Intelligence
   ----------------------------------------------------------------------------
   درجة واحدة صادقة لكل محاضرة من مصدرين حقيقيين:
     • اختبارات الدروس (lesson_quiz_attempts عبر أيام الخطة)
     • تشخيص AI (ai_diagnostic_sessions: مصادرها + نسبتها)
   الحكم مش مجرد آخر درجة: **نمط الفشل** بيدخل في القرار — محاضرة نجح فيها
   61% بعد فشلين بتتعامل مختلف عن محاضرة متقنها من أول مرة.
   ========================================================================== */

export const SOLID_THRESHOLD = 80;

/** قياس واحد على محاضرة — الترتيب في المصدر أحدث أولاً. */
export interface LectureEvidence {
  lectureId: string;
  /** 0..100 */
  scorePct: number;
  kind: "lesson_quiz" | "ai_diagnostic";
}

export type MasteryStatus = "no_evidence" | "weak" | "shaky" | "solid";
export type MasteryNeed = "extra_training" | "review" | "none";

export interface LectureMastery {
  lectureId: string;
  /** آخر قياس — null لو مفيش. */
  latest: number | null;
  /** متوسط كل القياسات — null لو مفيش. */
  average: number | null;
  attempts: number;
  /** قياسات تحت عتبة الضعف. */
  failedAttempts: number;
  status: MasteryStatus;
  /**
   * النية التكيفية: فشل متكرر أو آخر قياس ضعيف ⇒ تدريب إضافي؛
   * دون المستوى المتين ⇒ مراجعة؛ متين ⇒ مفيش تدخل.
   */
  need: MasteryNeed;
}

/** حكم واحد لكل محاضرة — pure وصادق: مفيش قياس ⇒ مفيش ادعاء إتقان. */
export function lectureMastery(
  evidence: LectureEvidence[],
  lectureIds: readonly string[],
  weakThreshold: number = WEAK_THRESHOLD,
  solidThreshold: number = SOLID_THRESHOLD
): LectureMastery[] {
  return lectureIds.map((lectureId) => {
    const scores = evidence
      .filter((e) => e.lectureId === lectureId && Number.isFinite(e.scorePct))
      .map((e) => e.scorePct);
    if (scores.length === 0) {
      return {
        lectureId,
        latest: null,
        average: null,
        attempts: 0,
        failedAttempts: 0,
        status: "no_evidence" as const,
        need: "none" as const,
      };
    }
    const latest = scores[0];
    const average = Math.round(scores.reduce((s, x) => s + x, 0) / scores.length);
    const failedAttempts = scores.filter((s) => s < weakThreshold).length;

    const status: MasteryStatus =
      latest < weakThreshold ? "weak" : latest < solidThreshold ? "shaky" : "solid";
    // النمط يحكم: فشل متكرر ⇒ تدريب حتى لو آخر قياس عدي (61%) —
    // نجاح واحد فوق العتبة بعد فشلين مش إتقان.
    const need: MasteryNeed =
      failedAttempts >= 2 || status === "weak"
        ? "extra_training"
        : status === "shaky"
          ? "review"
          : "none";

    return { lectureId, latest, average, attempts: scores.length, failedAttempts, status, need };
  });
}

/** محاولة كويز دروس — من lesson_quiz_attempts (مكتملة). */
export interface QuizAttemptRow {
  dayId: string | null;
  score: number;
  total: number;
}

/**
 * يترجم محاولات الكويز لإثبات لكل محاضرة — كويز اليوم بيقيس محاضرات اليوم
 * كلها فبيوزّع على المحاضرات المرتبطة باليوم (dayLectureMap من أيام الخطة).
 * المحاولات الأحدث أولاً في rows — الترتيب بيحافظ عليه.
 */
export function lectureEvidenceFromQuizzes(
  rows: QuizAttemptRow[],
  dayLectureMap: ReadonlyMap<string, string[]>
): LectureEvidence[] {
  const out: LectureEvidence[] = [];
  for (const r of rows) {
    if (!r.dayId || r.total <= 0) continue;
    const lectures = dayLectureMap.get(r.dayId);
    if (!lectures || lectures.length === 0) continue;
    const scorePct = Math.round((r.score / r.total) * 100);
    if (!Number.isFinite(scorePct)) continue;
    for (const lectureId of lectures) {
      out.push({ lectureId, scorePct, kind: "lesson_quiz" });
    }
  }
  return out;
}

/** جلسة تشخيص AI — مصادرها ونسبتها (مكتملة). */
export interface AiSessionEvidenceRow {
  lectureIds: string[];
  scorePct: number | null;
}

/** جلسة التشخيص الواحدة بتقيس محاضراتها المصدرية كلها. */
export function lectureEvidenceFromAiSessions(
  rows: AiSessionEvidenceRow[]
): LectureEvidence[] {
  const out: LectureEvidence[] = [];
  for (const r of rows) {
    if (r.scorePct === null || !Number.isFinite(r.scorePct)) continue;
    for (const lectureId of r.lectureIds) {
      out.push({ lectureId, scorePct: r.scorePct, kind: "ai_diagnostic" });
    }
  }
  return out;
}
