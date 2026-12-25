// lib/magic/planner-suggestions.ts
//
// 🎯 اقتراحات مهام صفحة المخطط — منطق pure بدون AI.
// المهمة دي اقتراح: الطالب هو اللي بيضغط «أضف» — من غير أي إنشاء تلقائي
// (نفس مبدأ plan-draft: المقترح مش منفّذ).
// المصادر: الخطة النشطة (exam plan) + مادة الطالب + مهامه المفتوحة.

export interface PlannerSuggestion {
  id: string;
  icon: string;
  title: string;
  dueDate?: string;
  /** 1 عادي / 2 مهم — نفس ترميز planner_goals. */
  priority: 1 | 2;
  reason: string;
}

export interface PlannerSuggestionsInput {
  today: string;
  /** مادة الخطة النشطة — null لو مفيش خطة. */
  subject?: string | null;
  /** عنوان مهمة النهارده من الخطة — null لو خلصت أو مفيش. */
  todayTask?: string | null;
  /** عناوين المهام المفتوحة (المتأخرة الأول). */
  openTasks?: string[];
  /** خطة مذاكرة محفوظة في استوديو ماجيكلي — مهام النهاردة منها. */
  studioPlan?: { title: string; subject?: string | null; todayTasks: Array<{ topic: string; priority?: string | null }> } | null;
}

/** أقصى عدد اقتراحات معروض. */
export const MAX_PLANNER_SUGGESTIONS = 3;

function dedupeByTitle(items: PlannerSuggestion[], seen: Set<string>): PlannerSuggestion[] {
  const out: PlannerSuggestion[] = [];
  for (const item of items) {
    const key = item.title.trim();
    if (seen.has(key)) continue;
    // لو المهمة المقترحة موجودة أصلاً في قايمته — منقترحهاش تاني.
    seen.add(key);
    out.push(item);
  }
  return out.slice(0, MAX_PLANNER_SUGGESTIONS);
}

export function buildPlannerSuggestions(input: PlannerSuggestionsInput): PlannerSuggestion[] {
  // لو مفيش أي اقتراح شخصي (مفيش خطة ولا مادة ولا مهام ولا خطة استوديو) — بداية آمنة:
  // ارفع محاضرة + اختبار سريع.
  const hasPersonal =
    Boolean(input.todayTask?.trim()) ||
    Boolean(input.subject?.trim()) ||
    (input.openTasks?.length ?? 0) > 0 ||
    (input.studioPlan?.todayTasks.length ?? 0) > 0;
  if (!hasPersonal) {
    return [
      {
        id: "first_upload",
        icon: "📤",
        title: "ارفع أول محاضرة وألخصها",
        dueDate: input.today,
        priority: 1,
        reason: "أول خطوة — Magic هيشرحها ويجهزلك اختبار منها",
      },
      {
        id: "self_quiz",
        icon: "🧪",
        title: "اختبار سريع على آخر جزء ذاكرته",
        dueDate: input.today,
        priority: 1,
        reason: "أقوى طريقة تثبيت — وMagic يجهزهالك في الشات",
      },
    ];
  }

  const seen = new Set((input.openTasks ?? []).map((t) => t.trim()));
  const candidates: PlannerSuggestion[] = [];

  // المادة: من الخطة النشطة، أو من خطة الاستوديو لو مفيش خطة امتحان.
  const subject = input.subject?.trim() || input.studioPlan?.subject?.trim() || "";

  // ١) مهمة النهارده من الخطة النشطة — الأولوية القصوى.
  if (input.todayTask?.trim()) {
    candidates.push({
      id: "plan_today",
      icon: "🎯",
      title: `كمّل خطتك: ${input.todayTask.trim()}`,
      dueDate: input.today,
      priority: 2,
      reason: "من خطتك النشطة — مهمة النهارده",
    });
  }

  // ١ب) مهام النهارده من خطة استوديو ماجيكلي — أولوية حسب الأولوية اللي في الخطة.
  for (const [i, task] of (input.studioPlan?.todayTasks ?? []).entries()) {
    const title = task.topic.trim();
    if (!title) continue;
    candidates.push({
      id: `studio_today_${i}`,
      icon: "🗓️",
      title: title.length > 60 ? `${title.slice(0, 57)}…` : title,
      dueDate: input.today,
      priority: task.priority === "عالية" ? 2 : 1,
      reason: `من خطتك في استوديو ماجيكلي — «${input.studioPlan!.title}»`,
    });
  }

  // ٢) مراجعة سريعة للمادة.
  if (subject) {
    candidates.push({
      id: "subject_review",
      icon: "📖",
      title: `مراجعة سريعة: ${subject}`,
      dueDate: input.today,
      priority: 1,
      reason: "ربع ساعة مراجعة بتثبّت أكتر من ساعتين قراية",
    });
  }

  // ٣) اختبار نفسك — دايمًا مقترح، أقوى طريقة تثبيت.
  candidates.push({
    id: "self_quiz",
    icon: "🧪",
    title: subject
      ? `اختبار سريع: ${subject}`
      : "اختبار سريع على آخر جزء ذاكرته",
    dueDate: input.today,
    priority: 1,
    reason: "أقوى طريقة تثبيت — وMagic يجهزهالك في الشات",
  });

  return dedupeByTitle(candidates, seen);
}
