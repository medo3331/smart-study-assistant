import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { fetchActiveExamPlan, todaysDay, todayISO } from "@/lib/exam-plans";
import { fetchGoals, insertGoal } from "@/lib/pages-data";
import { buildDailyMissions, isDailyMissionTitle } from "@/lib/magic/daily-tasks";
import { levelFromXp } from "@/lib/shop/economy";
import { daysSinceStudy } from "@/lib/magic/greeting";

/* ==========================================================================
   📅 مهام اليوم (نمط Duolingo) — 3 مهام بتتولد كل يوم على مقاس الطالب.
   GET  → مهام النهارده (بتتولد لو متولدتش).
   POST → إعادة توليد قسري بعد التأكد إن مفيش مهام النهارده (نفس المنطق).
   التوليد idempotent: مرة واحدة في اليوم — بعد الإنهاء ما بترجعش.
   ========================================================================== */

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  try {
    const todayIso = todayISO();
    const [planResult, profileResult, goalsResult] = await Promise.all([
      fetchActiveExamPlan(supabase, user.id).catch(() => ({ data: null })),
      supabase
        .from("profiles")
        .select("xp, last_study_day")
        .eq("id", user.id)
        .maybeSingle()
        .then((r: { data: { xp: number | null; last_study_day: string | null } | null }) => r.data)
        .catch(() => null),
      fetchGoals(supabase, user.id).catch(() => ({ data: null })),
    ]);

    const goals = goalsResult.data ?? [];
    const todayMissions = goals.filter(
      (g) => isDailyMissionTitle(g.title) && g.dueDate === todayIso,
    );

    // التوليد مرة واحدة في اليوم — موجودة (حتى المنجزة) = بنرجعها بس.
    if (todayMissions.length === 0) {
      const plan = planResult.data;
      const today = plan ? todaysDay(plan) : null;
      const profile = profileResult as { xp?: number | null; last_study_day?: string | null } | null;
      const openTasks = goals
        .filter((g) => !g.isDone)
        .sort(
          (a, b) =>
            (b.priority - a.priority) ||
            ((a.dueDate ?? "9999-12-31") < (b.dueDate ?? "9999-12-31") ? -1 : 1),
        )
        .slice(0, 5)
        .map((g) => g.title);
      const missions = buildDailyMissions({
        today: todayIso,
        seed: user.id,
        subject: plan?.subject ?? null,
        planTodayTask: today && !today.isDone ? today.title : null,
        openTaskTitles: openTasks,
        level: levelFromXp(profile?.xp ?? 0),
        missedDays: profile?.last_study_day ? daysSinceStudy(profile.last_study_day, todayIso) : null,
      });
      const inserted: string[] = [];
      for (const m of missions) {
        const res = await insertGoal(supabase, user.id, { title: m.title, dueDate: todayIso, priority: m.priority });
        if (res.data) inserted.push(m.title);
      }
      if (inserted.length > 0) {
        return NextResponse.json({ ok: true, generated: true, missions });
      }
      return NextResponse.json({ ok: true, generated: false, missions: [] });
    }

    return NextResponse.json({
      ok: true,
      generated: false,
      missions: todayMissions.map((g) => ({ title: g.title, done: g.isDone })),
    });
  } catch (err) {
    console.error("magic-daily-tasks:", err);
    return NextResponse.json({ ok: false, error: "حصل خطأ غير متوقع." }, { status: 500 });
  }
}
