// lib/lesson/study-session.ts
//
// ⏱️ Study with Me — جلسة مذاكرة (Pomodoro مبسط 25/5 أو حر):
//   • هدف الجلسة: أقسام محددة من outline الدرس
//   • عداد وقت مذاكرة فعلي — بيعدّ بس لما التاب **ظاهر** (document.visibilityState)
//   • حالة الجلسة في localStorage (`lesson-study-session:<dayId>`) — بدون سيرفر
//   • ملخص نهاية الجلسة: دقائق التركيز + الأقسام المغطاة
//
// الملف نقّي (pure) — قابل للاختبار مباشرة بـ vitest.

/** مدة التركيز والراحة (بومودورو مبسط) — بالثواني. */
export const POMODORO_FOCUS_SECONDS = 25 * 60;
export const POMODORO_BREAK_SECONDS = 5 * 60;

export type StudyPhase = "focus" | "break";

export type StudySession = {
  /** أقسام الهدف (معرّفات outline). */
  goal: string[];
  /** ISO — بداية الجلسة. */
  startedAt: string;
  /** إجمالي ثواني المذاكرة الفعلية (التاب ظاهر أثناءها). */
  focusSeconds: number;
  /** عدد جلسات التركيز المكتملة (بومودوروهات). */
  completedFocusRounds: number;
  /** الطور الحالي. */
  phase: StudyPhase;
  /** ثواني المتبقية في الطور الحالي — null = وضع حر (بدون بومودورو). */
  phaseRemaining: number | null;
};

/** قراءة/تحقق جلسة مخزّنة — best-effort ⇒ null لأي شكل تالف. */
export function readStudySession(raw: unknown): StudySession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.goal) || typeof record.startedAt !== "string") return null;
  const goal = record.goal.filter((g): g is string => typeof g === "string" && g.trim().length > 0);
  const phase: StudyPhase = record.phase === "break" ? "break" : "focus";
  return {
    goal,
    startedAt: record.startedAt.slice(0, 40),
    focusSeconds: typeof record.focusSeconds === "number" && Number.isFinite(record.focusSeconds) && record.focusSeconds >= 0 ? Math.floor(record.focusSeconds) : 0,
    completedFocusRounds: typeof record.completedFocusRounds === "number" && Number.isInteger(record.completedFocusRounds) && record.completedFocusRounds >= 0 ? record.completedFocusRounds : 0,
    phase,
    phaseRemaining:
      typeof record.phaseRemaining === "number" && Number.isFinite(record.phaseRemaining) && record.phaseRemaining >= 0
        ? Math.floor(record.phaseRemaining)
        : null,
  };
}

/** جلسة جديدة — pomodoro=false ⇒ وضع حر (phaseRemaining null). */
export function startStudySession(goal: string[], pomodoro: boolean): StudySession {
  return {
    goal: goal.filter((g) => g.trim()),
    startedAt: new Date().toISOString(),
    focusSeconds: 0,
    completedFocusRounds: 0,
    phase: "focus",
    phaseRemaining: pomodoro ? POMODORO_FOCUS_SECONDS : null,
  };
}

/**
 * نبضة الساعة (ثانية) — بتُستدعى من setInterval في المكوّن:
 *   • عدّاد المذاكرة الفعلية بيزيد **فقط** لو التاب ظاهر (visible) وطور التركيز.
 *   • بومودورو: انتهاء التركيز ⇒ راحة (round مكتمل) — انتهاء الراحة ⇒ تركيز جديد.
 *   • وضع حر: التركيز مستمر — العدّاد بس بيكبر.
 * بنرجّع جلسة جديدة + حدث اختياري (لتنبيهات UI).
 */
export function tickStudySession(
  session: StudySession,
  opts: { visible: boolean; seconds?: number }
): { session: StudySession; event: "focus-done" | "break-done" | null } {
  const step = Math.max(1, Math.floor(opts.seconds ?? 1));

  // التاب مخفي أو طور راحة ⇒ الوقت مش بيتحسب (المبدأ: عدّاد مذاكرة فعلية).
  if (!opts.visible || session.phase !== "focus") {
    // الراحة بتعدّي في الوقت برضه (بومودورو) — من غير عدّاد تركيز.
    if (opts.visible && session.phase === "break" && session.phaseRemaining != null) {
      const remaining = session.phaseRemaining - step;
      if (remaining <= 0) {
        return {
          session: { ...session, phase: "focus", phaseRemaining: POMODORO_FOCUS_SECONDS },
          event: "break-done",
        };
      }
      return { session: { ...session, phaseRemaining: remaining }, event: null };
    }
    return { session, event: null };
  }

  const focusSeconds = session.focusSeconds + step;
  if (session.phaseRemaining == null) {
    // وضع حر — مفيش أطوار.
    return { session: { ...session, focusSeconds }, event: null };
  }
  const remaining = session.phaseRemaining - step;
  if (remaining <= 0) {
    return {
      session: {
        ...session,
        focusSeconds,
        completedFocusRounds: session.completedFocusRounds + 1,
        phase: "break",
        phaseRemaining: POMODORO_BREAK_SECONDS,
      },
      event: "focus-done",
    };
  }
  return { session: { ...session, focusSeconds, phaseRemaining: remaining }, event: null };
}

/** تنسيق mm:ss / h:mm:ss للعرض. */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** الأقسام المغطاة من هدف الجلسة — لعرض ملخص النهاية. */
export function coveredGoalSections(session: StudySession, visitedSectionIds: Set<string>): string[] {
  return session.goal.filter((sectionId) => visitedSectionIds.has(sectionId));
}

/** مفتاح localStorage لجلسة الدرس. */
export function studySessionKey(dayId: string): string {
  return `lesson-study-session:${dayId}`;
}
