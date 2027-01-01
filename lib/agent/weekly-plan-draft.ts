// lib/agent/weekly-plan-draft.ts
//
// مسودة خطة أسبوعية من شات Magic. العقد ده منفصل عن ```plan الخاص بامتحان
// لأن الخطة الأسبوعية ممكن تكون من غير امتحان، ولأنها بتتحفظ في ai_study_plans.
// الطالب هو اللي يعتمدها؛ الموديل ماقدرش يكتب في حسابه مباشرة.

export const WEEKLY_PLAN_DRAFT_LIMITS = {
  title: 120,
  subject: 120,
  overview: 500,
  focus: 240,
  topic: 240,
  tip: 240,
  minDays: 1,
  maxDays: 7,
  maxTasksPerDay: 8,
  minDailyMinutes: 15,
  maxDailyMinutes: 720,
  minTaskMinutes: 5,
  maxTaskMinutes: 480,
} as const;

export const WEEKLY_PLAN_PRIORITIES = ["عالية", "متوسطة", "منخفضة"] as const;
export type WeeklyPlanPriority = (typeof WEEKLY_PLAN_PRIORITIES)[number];

export interface WeeklyPlanDraftTask {
  topic: string;
  durationMinutes: number;
  startTime?: string;
  priority?: WeeklyPlanPriority;
}

export interface WeeklyPlanDraftDay {
  date: string;
  focus: string;
  tasks: WeeklyPlanDraftTask[];
}

export interface WeeklyPlanDraft {
  title: string;
  subject?: string;
  overview?: string;
  startDate: string;
  dailyMinutes: number;
  days: WeeklyPlanDraftDay[];
  tips: string[];
}

export type WeeklyPlanDraftValidation =
  | { draft: WeeklyPlanDraft; error: null }
  | { draft: null; error: string };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;
const WEEKLY_PLAN_FENCE_RE = /```weekly_plan\s*\n([\s\S]*?)```/;

function clampStr(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isValidISODate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function isValidTime(value: string): boolean {
  const match = TIME_RE.exec(value);
  if (!match) return false;
  return Number(match[1]) >= 0 && Number(match[1]) <= 23 && Number(match[2]) >= 0 && Number(match[2]) <= 59;
}

function numberInRange(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isInteger(number) && number >= min && number <= max ? number : null;
}

function optionalPriority(value: unknown): WeeklyPlanPriority | null | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return WEEKLY_PLAN_PRIORITIES.includes(value as WeeklyPlanPriority) ? (value as WeeklyPlanPriority) : null;
}

/** استخراج كتلة weekly_plan من رد المساعد. */
export function extractWeeklyPlanDraft(message: string): { draft: WeeklyPlanDraft; raw: string } | null {
  const match = WEEKLY_PLAN_FENCE_RE.exec(message || "");
  if (!match) return null;
  try {
    const result = validateWeeklyPlanDraft(JSON.parse(match[1]));
    return result.draft ? { draft: result.draft, raw: match[0] } : null;
  } catch {
    return null;
  }
}

/** إزالة الكتلة من نص الرد قبل عرضه، حتى ماينعرضش JSON خام للطالب. */
export function stripWeeklyPlanFence(message: string): string {
  return (message || "").replace(WEEKLY_PLAN_FENCE_RE, "").trimEnd();
}

/**
 * تحقق صارم قبل الحفظ. التواريخ والأوقات بتتحقق تقويميًا، والمدة بتبقى عدد
 * صحيح داخل سقف معقول — الموديل مايقدرش يفرض جدولة مستحيلة.
 */
export function validateWeeklyPlanDraft(input: unknown): WeeklyPlanDraftValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { draft: null, error: "البيانات المبعوتة غير صالحة." };
  }
  const body = input as Record<string, unknown>;

  const title = clampStr(body.title, WEEKLY_PLAN_DRAFT_LIMITS.title) || "خطة مذاكرة أسبوعية";
  const subject = clampStr(body.subject, WEEKLY_PLAN_DRAFT_LIMITS.subject);
  const overview = clampStr(body.overview, WEEKLY_PLAN_DRAFT_LIMITS.overview);
  const startDate = clampStr(body.startDate, 10);
  if (!isValidISODate(startDate)) {
    return { draft: null, error: "تاريخ بداية الخطة لازم يكون تاريخ صحيح بصيغة YYYY-MM-DD." };
  }

  const dailyMinutes = numberInRange(
    body.dailyMinutes,
    WEEKLY_PLAN_DRAFT_LIMITS.minDailyMinutes,
    WEEKLY_PLAN_DRAFT_LIMITS.maxDailyMinutes,
  );
  if (dailyMinutes === null) {
    return {
      draft: null,
      error: `الوقت المتاح يوميًا لازم يكون بين ${WEEKLY_PLAN_DRAFT_LIMITS.minDailyMinutes} و ${WEEKLY_PLAN_DRAFT_LIMITS.maxDailyMinutes} دقيقة.`,
    };
  }

  if (
    !Array.isArray(body.days) ||
    body.days.length < WEEKLY_PLAN_DRAFT_LIMITS.minDays ||
    body.days.length > WEEKLY_PLAN_DRAFT_LIMITS.maxDays
  ) {
    return {
      draft: null,
      error: `الخطة الأسبوعية لازم يكون فيها بين ${WEEKLY_PLAN_DRAFT_LIMITS.minDays} و ${WEEKLY_PLAN_DRAFT_LIMITS.maxDays} أيام.`,
    };
  }

  const days: WeeklyPlanDraftDay[] = [];
  const usedDates = new Set<string>();
  for (const value of body.days) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { draft: null, error: "شكل أحد أيام الخطة غير صالح." };
    }
    const day = value as Record<string, unknown>;
    const date = clampStr(day.date, 10);
    if (!isValidISODate(date) || date < startDate || usedDates.has(date)) {
      return { draft: null, error: "تواريخ أيام الخطة لازم تكون صحيحة، مفهاش تكرار، ومش قبل بداية الخطة." };
    }
    usedDates.add(date);

    const focus = clampStr(day.focus ?? day.title, WEEKLY_PLAN_DRAFT_LIMITS.focus);
    if (!focus) return { draft: null, error: "كل يوم في الخطة محتاج محور واضح." };
    if (!Array.isArray(day.tasks) || day.tasks.length === 0 || day.tasks.length > WEEKLY_PLAN_DRAFT_LIMITS.maxTasksPerDay) {
      return {
        draft: null,
        error: `كل يوم محتاج بين مهمة واحدة و ${WEEKLY_PLAN_DRAFT_LIMITS.maxTasksPerDay} مهام.`,
      };
    }

    const tasks: WeeklyPlanDraftTask[] = [];
    for (const taskValue of day.tasks) {
      if (!taskValue || typeof taskValue !== "object" || Array.isArray(taskValue)) {
        return { draft: null, error: "شكل إحدى مهام اليوم غير صالح." };
      }
      const task = taskValue as Record<string, unknown>;
      const topic = clampStr(task.topic ?? task.title, WEEKLY_PLAN_DRAFT_LIMITS.topic);
      if (!topic) return { draft: null, error: "كل مهمة في الخطة محتاج عنوان واضح." };
      const durationMinutes = numberInRange(
        task.durationMinutes ?? task.duration_minutes,
        WEEKLY_PLAN_DRAFT_LIMITS.minTaskMinutes,
        WEEKLY_PLAN_DRAFT_LIMITS.maxTaskMinutes,
      );
      if (durationMinutes === null) {
        return { draft: null, error: "مدة كل مهمة لازم تكون رقم صحيح ضمن المدى المسموح." };
      }
      const rawStartTime = clampStr(task.startTime ?? task.start_time, 5);
      if (rawStartTime && !isValidTime(rawStartTime)) {
        return { draft: null, error: "وقت بداية المهمة لازم يكون بصيغة HH:mm." };
      }
      const priority = optionalPriority(task.priority);
      if (priority === null) return { draft: null, error: "أولوية المهمة غير معروفة." };
      tasks.push({
        topic,
        durationMinutes,
        ...(rawStartTime ? { startTime: rawStartTime } : {}),
        ...(priority ? { priority } : {}),
      });
    }

    const totalMinutes = tasks.reduce((sum, task) => sum + task.durationMinutes, 0);
    if (totalMinutes > dailyMinutes) {
      return { draft: null, error: `مهام يوم ${date} بتتعدّى الوقت المتاح لك (${dailyMinutes} دقيقة).` };
    }
    days.push({ date, focus, tasks });
  }

  days.sort((a, b) => a.date.localeCompare(b.date));
  const tips = Array.isArray(body.tips)
    ? body.tips.map((tip) => clampStr(tip, WEEKLY_PLAN_DRAFT_LIMITS.tip)).filter(Boolean).slice(0, 6)
    : [];

  return {
    draft: {
      title,
      ...(subject ? { subject } : {}),
      ...(overview ? { overview } : {}),
      startDate,
      dailyMinutes,
      days,
      tips,
    },
    error: null,
  };
}
