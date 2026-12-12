// lib/magic/studio-plan.ts
//
// 🗓️ خطط الاستوديو × ماجيك — قراءة pure لخطة المذاكرة المحفوظة في
// استوديو ماجيكلي (ai_study_plans) عشان ماجيك يعرف «إيه اللي الطالب
// عايزه النهاردة» ويقترح ويوجّه عليها — بدون AI وبدون خصم.
//
// شكل plan_data متعاقد عليه مع /api/ai/study-plan:
//   { overview?, daily_schedule?: [{ day?, focus?, tasks?: [{ topic?, subject?,
//     duration_minutes?, priority? }] }], tips? }

export interface StudioPlanTask {
  topic: string;
  subject: string | null;
  durationMinutes: number | null;
  priority: string | null;
}

export interface StudioPlanSummary {
  title: string;
  subject: string | null;
  /** مهام يوم النهاردة من الخطة — فاضية لو مفيش يوم مطابق. */
  todayTasks: StudioPlanTask[];
}

/** اسم يوم الأسبوع بالعربي (ar-EG) من تاريخ ISO — زي ما المولّد بيسمي الأيام. */
export function arabicWeekday(todayISO: string): string {
  try {
    return new Date(`${todayISO}T12:00:00`).toLocaleDateString("ar-EG", { weekday: "long" });
  } catch {
    return "";
  }
}

function toTask(raw: unknown): StudioPlanTask | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  const topic = typeof t.topic === "string" ? t.topic.trim() : "";
  if (!topic) return null;
  const minutes = Number(t.duration_minutes);
  return {
    topic: topic.slice(0, 120),
    subject: typeof t.subject === "string" && t.subject.trim() ? t.subject.trim().slice(0, 80) : null,
    durationMinutes: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : null,
    priority: typeof t.priority === "string" ? t.priority : null,
  };
}

/**
 * مهام النهاردة من خطة استوديو — بمطابقة اسم اليوم:
 *   - «السبت» أو «السبت 12 مارس» ↔ اسم نهاردة بالعربي.
 *   - تاريخ YYYY-MM-DD مكتوب جوّه اسم اليوم ↔ تاريخ نهاردة.
 * خطة «اليوم 1/2/…» مش ليها مرجع تاريخي — مبتتطابقش (مفيش تخمين).
 */
export function todaysStudioTasks(planRow: unknown, todayISO: string): StudioPlanTask[] {
  if (!planRow || typeof planRow !== "object") return [];
  const data = (planRow as Record<string, unknown>).plan_data;
  if (!data || typeof data !== "object") return [];
  const schedule = (data as Record<string, unknown>).daily_schedule;
  if (!Array.isArray(schedule)) return [];

  const weekday = arabicWeekday(todayISO);
  const todayDate = todayISO.slice(0, 10);
  const today = schedule.find((d) => {
    const day = (d as Record<string, unknown> | null)?.day;
    if (typeof day !== "string") return false;
    if (weekday && day.includes(weekday)) return true;
    return Boolean(todayDate) && day.includes(todayDate);
  });
  if (!today) return [];

  const tasks = (today as Record<string, unknown>).tasks;
  if (!Array.isArray(tasks)) return [];
  return tasks.map(toTask).filter((t): t is StudioPlanTask => t !== null);
}

/** تلخيص صف خطة لماجيك — title + subject + مهام النهاردة. */
export function summarizeStudioPlan(planRow: unknown, todayISO: string): StudioPlanSummary | null {
  if (!planRow || typeof planRow !== "object") return null;
  const row = planRow as Record<string, unknown>;
  const title = typeof row.title === "string" ? row.title : "";
  if (!title) return null;
  const subject = typeof row.subject === "string" && row.subject.trim() ? row.subject.trim() : null;
  return {
    title: title.slice(0, 120),
    subject,
    todayTasks: todaysStudioTasks(planRow, todayISO),
  };
}
