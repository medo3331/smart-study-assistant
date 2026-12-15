/**
 * 🎮 قارئ حالة لعبة الرحلة — Server-only
 * ═══════════════════════════════════════════════════════════════════
 * مصدر واحد للحقيقة بين خريطة الرحلة (/final-survival/journey/[planId])
 * وماجيك الوكيل (أداة journey_status): نفس المستويات، نفس القفل، نفس
 * النجوم والـ XP والـ Streak — مفيش منطق لعبة مكرر.
 *
 * ⚠️ Server-only: بيقرأ عبر عميل الطالب نفسه (RLS) — مفيش تسريب بين
 * الطلاب، ومفيش أي كتابة. كل الأرقام من بيانات حقيقية (lib/journey-game.ts
 * للمنطق الـ pure).
 */

import "server-only";

import { createClient } from "@/lib/supabase/server";
import { todayISO, type ExamPlan } from "@/lib/exam-plans";
import { buildLibraryLectureNodes } from "@/lib/journey";
import {
  buildGameLevels,
  bossState,
  journeyXp,
  streakFromDates,
  type GameLevel,
  type GameLevelInput,
} from "@/lib/journey-game";

/** حالة لعبة رحلة مادة واحدة — كلها أرقام حقيقية. */
export interface JourneyGameState {
  planId: string;
  subject: string;
  examDate: string;
  levels: GameLevel[];
  levelsDone: number;
  levelsTotal: number;
  /** عنوان وترتيب المستوى الحالي — null لو الكل خلص. */
  currentLevel: { number: number; title: string | null } | null;
  /** مجموع نجوم المستويات المكتملة. */
  starsTotal: number;
  /** XP الممنوح فعليًا من مستويات الرحلة. */
  xp: number;
  /** سلسلة أيام النشاط المتتالية لحد النهاردة. */
  streak: number;
  boss: "locked" | "unlocked" | "defeated";
  /** في تشخيص مكتمل للمادة؟ */
  hasDiagnostic: boolean;
  /** النهاردة فيه نشاط مذاكرة مسجّل؟ (لمزاج ماجيك) */
  completedToday: boolean;
}

/** لقب عناوين المصادر (lectures/materials) دفعة واحدة. */
async function fetchSourceTitles(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: string[]
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const [lectures, materials] = await Promise.all([
    supabase.from("lectures").select("id,title").in("id", ids),
    supabase.from("materials").select("id,title").in("id", ids),
  ]);
  const map: Record<string, string> = {};
  for (const row of lectures.data ?? []) map[row.id] = row.title || "محاضرة";
  for (const row of materials.data ?? []) map[row.id] = row.title || "مستند";
  return map;
}

/**
 * يقرأ حالة لعبة رحلة خطة واحدة — نفس منطق صفحة الخريطة بالحرف.
 * بلا كتابة وبلا تأثير جانبي: قراءة فقط عبر عميل الطالب.
 */
export async function readJourneyGameState(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  plan: ExamPlan,
  today: string = todayISO()
): Promise<JourneyGameState> {
  /* ── ١) عناوين المصادر ── */
  const sourceIds = plan.days.flatMap((d) => [...d.lectureIds, ...d.documentIds]);
  const titles = await fetchSourceTitles(supabase, sourceIds);

  /* ── ٢) مستويات المحاضرات — من الخطة المربوطة أو مكتبة الطالب ── */
  const dayByLecture = new Map<string, { dayId: string; done: boolean }>();
  for (const d of plan.days) {
    if (d.kind !== "content") continue;
    for (const lectureId of d.lectureIds) {
      if (!dayByLecture.has(lectureId)) dayByLecture.set(lectureId, { dayId: d.id, done: d.isDone });
    }
  }
  const planLinked = dayByLecture.size > 0;

  let levelNodes: Array<{ lectureId: string; title: string | null }>;
  let workspaceDayByLecture = new Map<string, string>();
  if (planLinked) {
    levelNodes = [...dayByLecture.keys()].map((id) => ({ lectureId: id, title: titles[id] ?? null }));
  } else {
    const { data: libRows } = await supabase
      .from("lectures")
      .select("id, title, status, workspace_day_id")
      .eq("user_id", userId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(60);
    const lib = ((libRows ?? []) as Array<{
      id: string; title: string | null; status: string; workspace_day_id: string | null;
    }>).map((r) => ({
      id: r.id, title: r.title, status: r.status, workspaceDayId: r.workspace_day_id,
    }));
    levelNodes = buildLibraryLectureNodes(lib, new Set()).map((n) => ({
      lectureId: n.lectureId,
      title: n.title,
    }));
    workspaceDayByLecture = new Map(
      lib.filter((l) => l.workspaceDayId !== null).map((l) => [l.id, l.workspaceDayId as string])
    );
  }

  /* ── ٣) درجات و XP حقيقية لكل يوم درس ── */
  const allDayIds = [
    ...levelNodes.map((n) =>
      planLinked ? dayByLecture.get(n.lectureId)?.dayId ?? null : workspaceDayByLecture.get(n.lectureId) ?? null
    ),
  ].filter((id): id is string => id !== null);
  const uniqueDayIds = [...new Set(allDayIds)];

  const [attemptsRes, daysRes, activityRes, simRes, diagRes] = await Promise.all([
    uniqueDayIds.length
      ? supabase
          .from("lesson_quiz_attempts")
          .select("day_id, score, total")
          .eq("user_id", userId)
          .eq("status", "passed")
          .in("day_id", uniqueDayIds)
          .limit(400)
      : Promise.resolve({ data: [] as Array<{ day_id: string; score: number | null; total: number | null }> }),
    uniqueDayIds.length
      ? supabase.from("study_days").select("id, xp_reward").in("id", uniqueDayIds)
      : Promise.resolve({ data: [] as Array<{ id: string; xp_reward: number | null }> }),
    supabase
      .from("activity_log")
      .select("activity_date")
      .eq("user_id", userId)
      .gt("tasks_completed", 0)
      .order("activity_date", { ascending: false })
      .limit(120),
    supabase
      .from("ai_diagnostic_sessions")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "completed")
      .eq("mode", "final_sim")
      .ilike("subject_name", plan.subject)
      .limit(1),
    supabase
      .from("ai_diagnostic_sessions")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "completed")
      .eq("mode", "diagnostic")
      .ilike("subject_name", plan.subject)
      .limit(1),
  ]);

  const bestPctByDay = new Map<string, number>();
  for (const a of (attemptsRes.data ?? []) as Array<{ day_id: string; score: number | null; total: number | null }>) {
    if (typeof a.score !== "number" || typeof a.total !== "number" || a.total <= 0) continue;
    const pct = Math.round((a.score / a.total) * 100);
    bestPctByDay.set(a.day_id, Math.max(bestPctByDay.get(a.day_id) ?? 0, pct));
  }
  const xpByDay = new Map<string, number>();
  for (const d of (daysRes.data ?? []) as Array<{ id: string; xp_reward: number | null }>) {
    if (typeof d.xp_reward === "number") xpByDay.set(d.id, d.xp_reward);
  }

  /* ── ٤) بناء المستويات (قفل متسلسل) ── */
  const levelInputs: GameLevelInput[] = levelNodes.map((n) => {
    if (planLinked) {
      const dayId = dayByLecture.get(n.lectureId)?.dayId ?? null;
      const planDone = dayByLecture.get(n.lectureId)?.done ?? false;
      return {
        lectureId: n.lectureId,
        dayId,
        title: n.title,
        bestPct: dayId ? bestPctByDay.get(dayId) ?? null : null,
        xpEarned: dayId ? xpByDay.get(dayId) ?? null : null,
        doneByPlan: planDone && (!dayId || !bestPctByDay.has(dayId)),
      };
    }
    const dayId = workspaceDayByLecture.get(n.lectureId) ?? null;
    return {
      lectureId: n.lectureId,
      dayId,
      title: n.title,
      bestPct: dayId ? bestPctByDay.get(dayId) ?? null : null,
      xpEarned: dayId ? xpByDay.get(dayId) ?? null : null,
    };
  });
  const levels = buildGameLevels(levelInputs);

  const levelsDone = levels.filter((l) => l.status === "done").length;
  const levelsTotal = levels.length;
  const current = levels.find((l) => l.status === "current") ?? null;
  const quizDayDone = plan.days.some((d) => d.kind === "quiz" && d.isDone);
  const simSessionDone = (simRes.data?.length ?? 0) > 0;
  const activityDates = ((activityRes.data ?? []) as Array<{ activity_date: string }>).map(
    (r) => r.activity_date
  );

  return {
    planId: plan.id,
    subject: plan.subject,
    examDate: plan.examDate,
    levels,
    levelsDone,
    levelsTotal,
    currentLevel: current ? { number: current.number, title: current.title } : null,
    starsTotal: levels.reduce((sum, l) => sum + l.stars, 0),
    xp: journeyXp(levels),
    streak: streakFromDates(activityDates, today),
    boss: bossState(levelsTotal > 0 && levelsDone === levelsTotal, quizDayDone || simSessionDone),
    hasDiagnostic: (diagRes.data?.length ?? 0) > 0,
    completedToday: activityDates.includes(today),
  };
}
