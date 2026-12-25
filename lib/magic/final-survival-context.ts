/**
 * 🧭 وضع زنقة الفاينل — جسر Magic Agent (Phase 5)
 * ═══════════════════════════════════════════════════════════════════
 * الوكيل هو المرشد الأكاديمي: عشان يرد بصدق على «إزاي وضعي؟» ويدلّ
 * الطالب على خطوته الجاية، محتاج نظرة صادقة على خططه النشطة.
 *
 * كل الأرقام من دوال lib/exam-plans.ts المحسوبة (daysUntilExam /
 * planProgress / todaysDay) — مفيش تخمين: مفيش خطة ⇒ مفيش ادعاء وضع.
 * الصياغة pure وقابلة للاختبار؛ القراءة عبر عميل الطالب نفسه (RLS).
 */

import {
  daysUntilExam,
  fetchSurvivalPlans,
  planProgress,
  todaysDay,
  todayISO,
  type ExamPlan,
} from "@/lib/exam-plans";

/** حالة مادة واحدة — أرقام حقيقية فقط. */
export interface SurvivalSubjectStatus {
  subject: string;
  /** YYYY-MM-DD */
  examDate: string;
  /** كام يوم فاضل للامتحان — سالب = فات. */
  daysLeft: number;
  /** 0..100 */
  progressPct: number;
  /** أيام الخطة اللي تاريخها فات وما اتعملتش. */
  overdueDays: number;
  /** عنوان مهمة اليوم/اللحاق — null لو مفيش. */
  nextTask: string | null;
}

/** يترجم خطط نشطة لحالات لكل مادة — ترتيبها كما رجعت القراءة (الأقرب امتحانًا أولًا). */
export function computeSurvivalStatuses(
  plans: readonly ExamPlan[],
  today: string = todayISO()
): SurvivalSubjectStatus[] {
  return plans.map((plan) => {
    const overdueDays = plan.days.filter((d) => !d.isDone && d.studyDate < today).length;
    const next = todaysDay(plan, today);
    return {
      subject: plan.subject,
      examDate: plan.examDate,
      daysLeft: daysUntilExam(plan, today),
      progressPct: planProgress(plan),
      overdueDays,
      nextTask: next && !next.isDone ? next.title : null,
    };
  });
}

/** كتلة بيانات صادقة للوكيل — تُحقن في Zone 2. صياغة بيانات فقط بلا توجيه سلوكي. */
export function formatSurvivalStatusBlock(statuses: readonly SurvivalSubjectStatus[]): string {
  if (statuses.length === 0) {
    return "لا توجد خطط زنقة الفاينل نشطة للطالب حاليًا.";
  }
  const lines = statuses.map((s) => {
    const parts = [
      `الامتحان ${s.examDate} (بعد ${s.daysLeft >= 0 ? s.daysLeft : `-${s.daysLeft}`} يوم${s.daysLeft < 0 ? " — التاريخ فات" : ""})`,
      `الإنجاز ${s.progressPct}%`,
      s.overdueDays > 0 ? `متأخر عن الخطة بـ ${s.overdueDays} ${s.overdueDays === 1 ? "يوم" : "أيام"}` : "مستقر على الخطة",
      s.nextTask ? `مهمة الحالية: «${s.nextTask}»` : "لا توجد مهمة محددة اليوم",
    ];
    return `- مادة «${s.subject}»: ${parts.join(" — ")}.`;
  });
  return ["خطط زنقة الفاينل النشطة:", ...lines].join("\n");
}

/** القراءة الفعلية من قاعدة البيانات — عبر عميل الطالب (RLS) فمفيش تسريب بين الطلاب. */
export async function buildFinalSurvivalBlock(
  supabase: Parameters<typeof fetchSurvivalPlans>[0],
  userId: string,
  today: string = todayISO()
): Promise<string> {
  try {
    const plansResult = await fetchSurvivalPlans(supabase, userId, today);
    if (plansResult.error) return "وضع زنقة الفاينل غير متاح حاليًا.";
    return formatSurvivalStatusBlock(computeSurvivalStatuses(plansResult.data, today));
  } catch {
    return "وضع زنقة الفاينل غير متاح حاليًا.";
  }
}
