/**
 * 📊 التقرير الأسبوعي — زنقة الفاينل (Final Survival 2.0)
 * ═══════════════════════════════════════════════════════════════════
 * أسبوع الطالب بأرقام صادقة من مصادرها الحقيقية:
 *   • دقايق المذاكرة → study_day_sessions (server-computed active_seconds)
 *   • اختبارات الدروس → lesson_quiz_attempts (passed/failed — server-corrected)
 *   • أيام الخطة المنجزة → exam_plan_days.is_done (بتتقفل بنجاح ≥60% فقط)
 *
 * Pure — بلا قاعدة بيانات ولا AI ⇒ صفر كريدت وقابل للاختبار مباشرة.
 * الأسبوع = آخر 7 أيام (بما فيهم النهاردة).
 */

export interface WeeklyReportInput {
  /** جلسات آخر 7 أيام: { startedAt (ISO), activeSeconds, status }. */
  sessions: Array<{ startedAt: string; activeSeconds: number; status: string }>;
  /** محاولات اختبارات الدروس المكتملة آخر 7 أيام (passed/failed). */
  attempts: Array<{ passed: boolean; scorePct: number | null; completedAt: string }>;
  /** أيام الخطة المنجزة آخر 7 أيام (عدد). */
  daysCompleted: number;
}

export interface WeeklyReport {
  /** إجمالي دقايق المذاكرة الفعلية (سيرفر-محسوبة). */
  minutesStudied: number;
  /** عدد الأيام اللي فيه مذاكرة فعلية (> دقيقة). */
  daysActive: number;
  /** عدد اختبارات الدروس المكتملة. */
  quizzesTaken: number;
  /** نسبة النجاح في الاختبارات (0..100) — null لو مفيش اختبارات. */
  quizPassRate: number | null;
  /** متوسط الدرجات (0..100) — null لو مفيش درجات. */
  avgScore: number | null;
  /** أيام الخطة اللي اتقفلت هذا الأسبوع. */
  daysCompleted: number;
  /** حكم صادق من سطر واحد — مبنياً على الأرقام نفسها، مش تشجيع فارغ. */
  verdict: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** بداية نافذة الأسبوع (ISO datetime) — للاستعلام عن آخر ٧ أيام. */
export function weekWindowStart(now: Date = new Date()): string {
  return new Date(now.getTime() - 7 * DAY_MS).toISOString();
}

/** بداية الأسبوع (ISO date فقط) — لفلاتر الأعمدة التاريخية. */
export function weekWindowStartDate(now: Date = new Date()): string {
  return weekWindowStart(now).slice(0, 10);
}

export function weeklyReport(input: WeeklyReportInput, now: Date = new Date()): WeeklyReport {
  const weekStart = now.getTime() - 7 * DAY_MS;

  const validSessions = input.sessions.filter((s) => {
    const t = new Date(s.startedAt).getTime();
    return !Number.isNaN(t) && t >= weekStart && s.status !== "abandoned";
  });
  const totalSeconds = validSessions.reduce((sum, s) => sum + Math.max(0, s.activeSeconds ?? 0), 0);
  const minutesStudied = Math.round(totalSeconds / 60);

  // أيام مذاكرة فعلية — يوم فيه دقيقة أو أكتر بس.
  const activeDays = new Set(
    validSessions
      .filter((s) => s.activeSeconds >= 60)
      .map((s) => new Date(s.startedAt).toISOString().slice(0, 10))
  ).size;

  const validAttempts = input.attempts.filter((a) => {
    const t = new Date(a.completedAt).getTime();
    return !Number.isNaN(t) && t >= weekStart;
  });
  const quizzesTaken = validAttempts.length;
  const quizPassRate =
    quizzesTaken > 0
      ? Math.round((validAttempts.filter((a) => a.passed).length / quizzesTaken) * 100)
      : null;
  const scores = validAttempts
    .map((a) => a.scorePct)
    .filter((s): s is number => typeof s === "number" && s >= 0 && s <= 100);
  const avgScore =
    scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;

  const daysCompleted = Math.max(0, input.daysCompleted);

  return {
    minutesStudied,
    daysActive: activeDays,
    quizzesTaken,
    quizPassRate,
    avgScore,
    daysCompleted,
    verdict: weeklyVerdict(minutesStudied, activeDays, quizzesTaken, quizPassRate, daysCompleted),
  };
}

/** الحكم: صادق ومحدد — بيوصف اللي حصل فعلاً وبيوجه للخطوة الجاية. */
function weeklyVerdict(
  minutes: number,
  days: number,
  quizzes: number,
  passRate: number | null,
  daysCompleted: number
): string {
  if (minutes === 0 && quizzes === 0) {
    return "أسبوع من غير مذاكرة — البداية من مستوى واحد مهمة: افتح خريطة الرحلة وابدأ أول محاضرة، حتى 30 دقيقة النهاردة أحسن من صفر.";
  }
  if (minutes < 120) {
    return `مذاكرتك خفيفة (${days > 0 ? `${days} ${days === 1 ? "يوم" : "أيام"} بس` : "وقت قليل"}) — خلي كل يوم فيه مهمة واحدة على الأقل تخلّصها بالكامل.`;
  }
  if (quizzes > 0 && passRate !== null && passRate < 60) {
    return "بتذاكر بس الاختبارات بتوريك إن الفهم مش ثابت — راجع البطاقات والزتونة للمحاضرات اللي وقفت عندها قبل ما تكمل جديد.";
  }
  if (quizzes === 0) {
    return "بتذاكر بانتظام — بس مفيش اختبارات الأسبوع ده: الفهم الحقيقي بيتقاس بالاختبار، حوّل كل محاضرة لاختبار.";
  }
  if (daysCompleted === 0) {
    return "مذاكرة كويسة واختبارات شغالة — بس مفيش يوم خطة اتقفل: أكّد اختبارات محاضرات الأسبوع عشان أيام خطتك تتقفل بنفسها.";
  }
  return `أسبوع قوي: ${days} ${days === 1 ? "يوم" : "أيام"} مذاكرة و${quizzes} ${quizzes === 1 ? "اختبار" : "اختبارات"} — حافظ على الإيقاع ده لحد الامتحان.`;
}
