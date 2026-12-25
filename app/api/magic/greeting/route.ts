import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { fetchActiveExamPlan, todaysDay, daysUntilExam, todayISO } from "@/lib/exam-plans";
import { fetchGoals, insertGoal } from "@/lib/pages-data";
import { buildMagicGreeting, type MagicGreeting } from "@/lib/magic/greeting";
import { buildDailyMissions, isDailyMissionTitle } from "@/lib/magic/daily-tasks";
import { buildWeeklyBadge } from "@/lib/magic/badges";
import { levelFromXp } from "@/lib/shop/economy";
import { daysSinceStudy } from "@/lib/magic/greeting";
import { normalizeMagicStyleId } from "@/lib/magic/magic-styles";
import { summarizeStudioPlan } from "@/lib/magic/studio-plan";
import type { StudentGender } from "@/lib/magic/greeting-variants";

/* ==========================================================================
   Magic Greeting — ترحيب الداشبورد واقتراحات اليوم (نمط Duolingo).
   منطق pure بدون AI ⇒ بدون خصم Credits. القراءات كلها best-effort:
   أي فشل بيرجّع ترحيب عام بدل خطأ.
   المرحلة 4: ترحيب متنوع حسب الطباع والجنس وحالة الطالب + مهام اليوم
   المولدة تلقائيًا (3/يوم) + شارة الأسبوع.
   ========================================================================== */

/** طالب الأمانة: نوع الجنس من profiles — قيمة غريبة = null. */
function normalizeGender(value: unknown): StudentGender {
  return value === "male" || value === "female" ? value : null;
}

export async function GET() {
  try {
    const { user, supabase, response: authError } = await requireUser("success");
    if (authError) return authError;

    const fallback: MagicGreeting = buildMagicGreeting({
      displayName: null,
      hour: new Date().getHours(),
      activePlan: null,
      workspaceFiles: 0,
    });

    const [planResult, materialsCount, lecturesCount, profileResult, goalsResult, tasksDoneCount, weekDoneCount, studioPlanRow] = await Promise.all([
      fetchActiveExamPlan(supabase, user.id).catch(() => ({ data: null, error: { kind: "GENERIC" as const, message: "" } })),
      supabase
        .from("materials")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .then((r: { count: number | null }) => r.count ?? 0)
        .catch(() => 0),
      supabase
        .from("lectures")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .then((r: { count: number | null }) => r.count ?? 0)
        .catch(() => 0),
      supabase
        .from("profiles")
        .select("display_name, xp, streak, last_study_day, magic_style, gender")
        .eq("id", user.id)
        .maybeSingle()
        /* PostgrestBuilder thenable مش Promise كامل — .catch لازم بعد .then() */
        .then((r: { data: { display_name: string | null; xp: number | null; streak: number | null; last_study_day: string | null; magic_style: string | null; gender: string | null } | null }) => r.data)
        .catch(() => null),
      fetchGoals(supabase, user.id).catch(() => ({ data: null, error: { kind: "GENERIC" as const, message: "" } })),
      supabase
        .from("planner_goals")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("is_done", true)
        .then((r: { count: number | null }) => r.count ?? 0)
        .catch(() => 0),
      // 📅 شارة الأسبوع — المهام المنجزة آخر 7 أيام.
      supabase
        .from("planner_goals")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("is_done", true)
        .gte("done_at", new Date(Date.now() - 6 * 86_400_000).toISOString())
        .then((r: { count: number | null }) => r.count ?? 0)
        .catch(() => 0),
      // 🗓️ أحدث خطة مذاكرة من استوديو ماجيكلي — عشان ماجيك يعرف الطالب عايز إيه.
      supabase
        .from("ai_study_plans")
        .select("title, subject, plan_data")
        .eq("is_archived", false)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
        /* PostgrestBuilder thenable مش Promise كامل — .catch لازم بعد .then() */
        .then((r: { data: { title: string | null; subject: string | null; plan_data: unknown } | null }) => r.data)
        .catch(() => null),
    ]);

    const plan = planResult.data;
    const today = plan ? todaysDay(plan) : null;

    // 🗓️ خطة الاستوديو — مهام النهاردة منها (best-effort: فشلها = بدونها).
    const todayIso = todayISO();
    const studioPlan = summarizeStudioPlan(studioPlanRow, todayIso);
    const studioTodayTask = studioPlan?.todayTasks[0]?.topic ?? null;
    // المادة: من خطة الامتحان، أو من خطة الاستوديو.
    const effectiveSubject = plan?.subject ?? studioPlan?.subject ?? null;
    const profile = profileResult as {
      display_name?: string | null;
      xp?: number | null;
      streak?: number | null;
      last_study_day?: string | null;
      magic_style?: string | null;
      gender?: string | null;
    } | null;

    // 🏅 المستوى والسلسلة + 📋 مهام المخطط المفتوحة (المهمّة الأول ثم الأقرب ميعادًا).
    const goals = goalsResult.data ?? [];
    const openGoals = goals
      .filter((g) => !g.isDone)
      .sort(
        (a, b) =>
          (b.priority - a.priority) ||
          ((a.dueDate ?? "9999-12-31") < (b.dueDate ?? "9999-12-31") ? -1 : 1),
      );
    const openTasks = openGoals.slice(0, 5).map((g) => g.title);

    // 📅 مهام اليوم (Duolingo) — توليد idempotent: لو متولدة النهارده مبتتولدش تاني.
    //    المولد pure وبذوره userId+اليوم ⇒ نفس المهام طول اليوم ومختلفة يوميًا.
    const styleId = normalizeMagicStyleId(profile?.magic_style);
    const gender = normalizeGender(profile?.gender);
    const level = levelFromXp(profile?.xp ?? 0);
    const missedDays =
      profile?.last_study_day ? daysSinceStudy(profile.last_study_day, todayIso) : null;
    try {
      const alreadyToday = goals.some((g) => isDailyMissionTitle(g.title) && g.dueDate === todayIso);
      if (!alreadyToday) {
        const missions = buildDailyMissions({
          today: todayIso,
          seed: user.id,
          subject: effectiveSubject,
          planTodayTask: (today && !today.isDone ? today.title : null) ?? studioTodayTask,
          openTaskTitles: openTasks,
          level,
          missedDays,
        });
        for (const m of missions) {
          await insertGoal(supabase, user.id, { title: m.title, dueDate: todayIso, priority: m.priority });
        }
      }
    } catch {
      // مهام اليوم best-effort — فشلها ما يبوظش الترحيب.
    }

    const greeting = buildMagicGreeting({
      displayName: profile?.display_name ?? null,
      hour: new Date().getHours(),
      activePlan: plan
        ? {
            subject: plan.subject,
            examDate: plan.examDate,
            daysLeft: daysUntilExam(plan),
            todayTask: today && !today.isDone ? { title: today.title } : null,
          }
        : null,
      workspaceFiles: (materialsCount ?? 0) + (lecturesCount ?? 0),
      economy: profile
        ? {
            xp: profile.xp ?? 0,
            streak: profile.streak ?? 1,
            lastStudyDay: profile.last_study_day ?? null,
            today: todayIso,
          }
        : null,
      tasks: openTasks,
      tasksDoneTotal: tasksDoneCount ?? 0,
      styleId,
      gender,
      seed: `${user.id}|${todayIso}`,
    });

    return NextResponse.json({
      success: true,
      greeting,
      fallback,
      // 📅 مهام اليوم المولدة (Duolingo) — الواجهة تعرضها جاهزة.
      dailyMissions: buildDailyMissions({
        today: todayIso,
        seed: user.id,
        subject: effectiveSubject,
        planTodayTask: (today && !today.isDone ? today.title : null) ?? studioTodayTask,
        openTaskTitles: openTasks,
        level: levelFromXp(profile?.xp ?? 0),
        missedDays,
      }),
      // 📅 شارة الأسبوع — المهام المنجزة آخر 7 أيام ضد الهدف.
      weekly: buildWeeklyBadge(weekDoneCount ?? 0),
      // 🎯 سياق الخطة النشطة — لاقتراحات صفحة المخطط (بالعناوين الخام).
      plan: plan ? { subject: plan.subject, todayTask: today && !today.isDone ? today.title : null } : null,
      // 🗓️ خطة استوديو ماجيكلي — مهام النهاردة منها، لنفس الاقتراحات.
      studioPlan: studioPlan
        ? { title: studioPlan.title, subject: studioPlan.subject, todayTasks: studioPlan.todayTasks.map((t) => ({ topic: t.topic, priority: t.priority })) }
        : null,
      // 🧭 خطوات «ابدأ صح» — من بيانات حقيقية، بتتقابل في الواجهة مع الخطوات اللي بضغطة.
      onboarding: {
        hasPlan: Boolean(plan || studioPlan),
        hasAnyTasks: goals.length > 0 || (tasksDoneCount ?? 0) > 0,
        studiedToday: profile?.last_study_day === todayIso,
        streak: profile?.streak ?? 0,
      },
    });
  } catch (err) {
    console.error("magic-greeting:", err);
    return NextResponse.json({ success: false, error: "حصل خطأ غير متوقع." }, { status: 500 });
  }
}
