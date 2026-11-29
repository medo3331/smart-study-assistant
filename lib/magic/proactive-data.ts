// lib/magic/proactive-data.ts
//
// 🔔 المرحلة 4 — طبقة بيانات الاستباقية: تجميع لقطة حالة الطالب من
//    مصادرها الحقيقية (نفس مصادر الترحيب) + قراءة/كتابة سجل الإرسال.
//    بتشتغل مع أي SupabaseClient (RLS للطالب، service_role للكرون).

import type { SupabaseClient } from "@supabase/supabase-js";
import { daysSinceStudy } from "@/lib/magic/greeting";
import {
  buildProactiveNudges,
  PROACTIVE_KINDS,
  type LastSentDays,
  type ProactiveKind,
  type ProactiveNudge,
  type ProactiveSnapshot,
} from "@/lib/magic/proactive";
import { fetchActiveExamPlan, todaysDay, daysUntilExam, type ExamPlan } from "@/lib/exam-plans";
import { fetchGoals } from "@/lib/pages-data";

/** بناء لقطة الطالب — كل القراءة best-effort (فشل = قيمة محايدة، لا يكسر). */
export async function loadProactiveSnapshot(
  supabase: SupabaseClient,
  userId: string,
  today: string
): Promise<ProactiveSnapshot> {
  const [profileResult, planResult, goalsResult] = await Promise.all([
    // PostgrestBuilder بيرث PromiseLike بس — Promise.resolve بيحوّله لـ Promise كامل.
    Promise.resolve(
      supabase.from("profiles").select("streak, last_study_day").eq("id", userId).maybeSingle()
    ).catch(() => null),
    fetchActiveExamPlan(supabase, userId, today).catch(() => ({ data: null, error: null })),
    fetchGoals(supabase, userId).catch(() => ({ data: null, error: null })),
  ]);

  const profile = (profileResult as { streak?: number | null; last_study_day?: string | null } | null) ?? null;
  const plan = (planResult as { data: ExamPlan | null }).data ?? null;
  const goals = ((goalsResult as { data: { title: string; dueDate: string | null; priority: number; isDone: boolean }[] | null }).data ?? []);

  const todayTask = plan ? todaysDay(plan, today) : null;

  return {
    today,
    streak: Math.floor(Number(profile?.streak) || 0),
    daysSinceStudy: profile?.last_study_day ? daysSinceStudy(profile.last_study_day, today) : null,
    activePlan: plan
      ? {
          subject: plan.subject,
          daysLeft: daysUntilExam(plan, today),
          todayTaskTitle: todayTask && !todayTask.isDone ? todayTask.title : null,
        }
      : null,
    openTasks: goals
      .filter((g) => !g.isDone)
      .map((g) => ({ title: g.title, dueDate: g.dueDate, priority: g.priority })),
  };
}

/** آخر يوم إرسال لكل نوع — من magic_proactive_log (best-effort). */
export async function loadLastSentDays(supabase: SupabaseClient, userId: string): Promise<LastSentDays> {
  const { data, error } = await supabase
    .from("magic_proactive_log")
    .select("kind, cairo_day")
    .eq("user_id", userId)
    .order("cairo_day", { ascending: false })
    .limit(30);
  if (error) return {};
  const last: LastSentDays = {};
  for (const row of (data ?? []) as Array<{ kind: string; cairo_day: string }>) {
    if (!(PROACTIVE_KINDS as readonly string[]).includes(row.kind)) continue;
    const kind = row.kind as ProactiveKind;
    if (!last[kind] || row.cairo_day > (last[kind] as string)) last[kind] = row.cairo_day;
  }
  return last;
}

/**
 * تسجيل الرسايل المرسومة في السجل — الـ unique (user_id,kind,cairo_day)
 * هو قفل التكرار: اللي اتسجل قبل كده بيترفض بصمت، وبنرجّع الجديد بس
 * (اللي فعلًا لازم يتعرض/يتبعت دلوقتي).
 */
export async function recordProactiveNudges(
  supabase: SupabaseClient,
  userId: string,
  today: string,
  nudges: ProactiveNudge[]
): Promise<ProactiveNudge[]> {
  const recorded: ProactiveNudge[] = [];
  for (const n of nudges) {
    const { error } = await supabase.from("magic_proactive_log").insert({
      user_id: userId,
      kind: n.kind,
      cairo_day: today,
      title: n.title,
      body: n.body,
      href: n.href,
    });
    if (!error) recorded.push(n);
    // تعارض الـ unique = اتبعتت النهارده خلاص — بنستبعدها بصمت.
  }
  return recorded;
}

/** المسار الكامل: لقطة + سجل → قرار → تسجيل. بيرجّع الجديد فقط. */
export async function computeAndRecordProactive(
  supabase: SupabaseClient,
  userId: string,
  today: string
): Promise<ProactiveNudge[]> {
  const [snapshot, lastSentDays] = await Promise.all([
    loadProactiveSnapshot(supabase, userId, today),
    loadLastSentDays(supabase, userId),
  ]);
  const nudges = buildProactiveNudges(snapshot, lastSentDays);
  if (nudges.length === 0) return [];
  return recordProactiveNudges(supabase, userId, today, nudges);
}
