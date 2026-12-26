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
  diagnosticVerdict,
  journeyXp,
  streakFromDates,
  type DiagnosticVerdict,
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
  /**
   * حلقة التشخيص — قرار ماجيك لكل محاضرة من آخر جلسة تشخيص مكتملة للمادة.
   * null = مفيش تشخيص مكتمل (أو فشل قراءته — مش بيفضّح القرار).
   */
  diagnostic: DiagnosticVerdict | null;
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

  /* ── ٢) مستويات الرحلة — محاضرات (lectures) وملفات (materials) ──
        الاثنين بيفتحوا نفس درس مساحة العمل عبر بوابة /workspace/lesson/[id] —
        البوابة بتدعم النوعين. النوع بيبان للطالب من العنوان نفسه (اسم الملف). */
  const dayBySource = new Map<string, { dayId: string; done: boolean }>();
  for (const d of plan.days) {
    if (d.kind !== "content") continue;
    for (const lectureId of d.lectureIds) {
      if (!dayBySource.has(lectureId)) dayBySource.set(lectureId, { dayId: d.id, done: d.isDone });
    }
    for (const docId of d.documentIds) {
      if (!dayBySource.has(docId)) dayBySource.set(docId, { dayId: d.id, done: d.isDone });
    }
  }
  const planLinked = dayBySource.size > 0;

  let levelNodes: Array<{ lectureId: string; title: string | null }> = [];
  let workspaceDayByLecture = new Map<string, string>();
  if (planLinked) {
    /* كل يوم محتوى في الخطة يبقى جزء من الرحلة:
         • اليوم عنده محاضرة/ملف → مستوياته من المصدر (بولادة الدرس من المصدر).
         • اليوم من غير مصدر → مستوى بيفتح درس الخطة نفسه، وشروحه بالذكاء
           الاصطناعي من موضوع اليوم (بيستهلك كريدت — مكتوب على الزر).
        يعني الخطة كاملة بتظهر، من غير ما الطالب يرفع حاجة. */
    levelNodes = [];
    for (const d of plan.days) {
      if (d.kind !== "content") continue;
      const srcIds = [...d.lectureIds, ...d.documentIds];
      if (srcIds.length > 0) {
        for (const id of srcIds) {
          if (levelNodes.some((n) => n.lectureId === id)) continue;
          levelNodes.push({ lectureId: id, title: titles[id] ?? null });
        }
      } else {
        levelNodes.push({ lectureId: d.id, title: d.title });
        // نفس معرّف اليوم في lectureId وdayId — الواجهة بتفهمها لرابط /lesson/[dayId].
        dayBySource.set(d.id, { dayId: d.id, done: d.isDone });
      }
    }
  } else {
    /* ── مصدر المستويات الصادق — الاختيار الصريح بس، مفيش توليد تلقائي:
          ١) محاضرات اختارها الطالب صراحةً لرحلة المادة دي (journey.lecture_ids).
          ٢) ملفات اختارها صراحةً (journey.document_ids) — بعد المحاضرات.
          مفيش اختيار ⇒ رحلة بلا مستويات، والواجهة بترشد الطالب يربط
          مصادره (أو يرفعها). ممنوع نولّد مستويات من المكتبة تلقائيًا —
          التسجيلات اللي ملهاش علاقة بالمادة بتحطّم الرحلة وبتضيع الطالب. ── */
    const explicitIds = [...new Set(plan.journeyLectureIds ?? [])].slice(0, 60);
    const explicitDocIds = [...new Set(plan.journeyDocumentIds ?? [])].slice(0, 60);

    if (explicitIds.length > 0) {
      const { data: libRows } = await supabase
        .from("lectures")
        .select("id, title, status, workspace_day_id, subject")
        .eq("user_id", userId)
        .is("deleted_at", null)
        .in("id", explicitIds)
        .limit(60);
      const lib = ((libRows ?? []) as Array<{
        id: string; title: string | null; status: string; workspace_day_id: string | null; subject: string | null;
      }>).map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        workspaceDayId: r.workspace_day_id,
        subject: r.subject,
      }));

      // بترتيب اختيار الطالب — مش ترتيب المكتبة.
      const byId = new Map(lib.map((l) => [l.id, l]));
      const ordered = explicitIds
        .map((id) => byId.get(id))
        .filter((l): l is (typeof lib)[number] => Boolean(l));

      levelNodes = buildLibraryLectureNodes(ordered, new Set()).map((n) => ({
        lectureId: n.lectureId,
        title: n.title,
      }));
      workspaceDayByLecture = new Map(
        ordered
          .filter((l) => l.workspaceDayId !== null)
          .map((l) => [l.id, l.workspaceDayId as string])
      );
    }

    /* ── ملفات الرحلة الصريحة (materials) — مستويات بعد المحاضرات ── */
    if (explicitDocIds.length > 0) {
      const { data: matRows } = await supabase
        .from("materials")
        .select("id, title, workspace_day_id")
        .eq("user_id", userId)
        .in("id", explicitDocIds);
      const matById = new Map(
        ((matRows ?? []) as Array<{ id: string; title: string | null; workspace_day_id: string | null }>).map(
          (m) => [m.id, m]
        )
      );
      for (const docId of explicitDocIds) {
        if (levelNodes.some((n) => n.lectureId === docId)) continue;
        const mat = matById.get(docId);
        // مفيش صف materials ⇒ الملف مش للطالب ده (أو اتمسح) — بنستبعده بصدق.
        if (!mat) continue;
        levelNodes.push({ lectureId: mat.id, title: mat.title });
        if (mat.workspace_day_id) workspaceDayByLecture.set(mat.id, mat.workspace_day_id);
      }
    }
  }

  /* ── ٢ب) التبسيط: المستوى = يوم الدرس نفسه ──
        لو الخطة من غير أي مصدر مربوطة (مفيش محاضرات/ملفات)، كل يوم محتوى
        في الخطة يبقى مستوى بيفتح درس الخطة مباشرة — شرح اليوم بالذكاء
        الاصطناعي من موضوعه (بيستهلك كريدت من الطالب، ومكتوب على الزر).
        يعني الطالب يبدأ الرحلة بكلمة مادة بس، من غير رفع أي ملف.
        ⚠️ المستوى اليومي بيستخدم نفس معرّف اليوم في lectureId وdayId —
        والواجهة بتفهمها من التساوي ده لرابط /lesson/[dayId]. ── */
  if (!planLinked && levelNodes.length === 0) {
    for (const d of plan.days) {
      if (d.kind !== "content") continue;
      levelNodes.push({ lectureId: d.id, title: d.title });
      workspaceDayByLecture.set(d.id, d.id);
    }
  }

  /* ── ٣) درجات و XP حقيقية لكل يوم درس ── */
  const allDayIds = [
    ...levelNodes.map((n) =>
      planLinked ? dayBySource.get(n.lectureId)?.dayId ?? null : workspaceDayByLecture.get(n.lectureId) ?? null
    ),
  ].filter((id): id is string => id !== null);
  const uniqueDayIds = [...new Set(allDayIds)];

  const [attemptsRes, daysRes, activityRes, simRes, diagRes] = await Promise.all([
    uniqueDayIds.length
      ? supabase
          .from("lesson_quiz_attempts")
          .select("day_id, score, total, status, created_at")
          .eq("user_id", userId)
          .in("status", ["passed", "failed"])
          .in("day_id", uniqueDayIds)
          .order("created_at", { ascending: true })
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
      .select("id, result, score_percentage")
      .eq("user_id", userId)
      .eq("status", "completed")
      .eq("mode", "diagnostic")
      .ilike("subject_name", plan.subject)
      .order("completed_at", { ascending: false })
      .limit(1),
  ]);

  /* ── درجات حقيقية لكل يوم: أفضل نجاح + حلقة الفشل (محاولات <60%) ── */
  const bestPctByDay = new Map<string, number>();
  const failedCountByDay = new Map<string, number>();
  const lastFailedPctByDay = new Map<string, number>();
  for (const a of (attemptsRes.data ?? []) as Array<{
    day_id: string; score: number | null; total: number | null; status: string;
  }>) {
    if (typeof a.score !== "number" || typeof a.total !== "number" || a.total <= 0) continue;
    const pct = Math.round((a.score / a.total) * 100);
    if (a.status === "passed") {
      bestPctByDay.set(a.day_id, Math.max(bestPctByDay.get(a.day_id) ?? 0, pct));
    } else {
      failedCountByDay.set(a.day_id, (failedCountByDay.get(a.day_id) ?? 0) + 1);
      lastFailedPctByDay.set(a.day_id, pct); // الأقدم أولاً ⇒ آخر فشل يفضل
    }
  }
  const xpByDay = new Map<string, number>();
  for (const d of (daysRes.data ?? []) as Array<{ id: string; xp_reward: number | null }>) {
    if (typeof d.xp_reward === "number") xpByDay.set(d.id, d.xp_reward);
  }

  /* ── ٤) بناء المستويات (قفل متسلسل) ── */
  const levelInputs: GameLevelInput[] = levelNodes.map((n) => {
    if (planLinked) {
      const dayId = dayBySource.get(n.lectureId)?.dayId ?? null;
      const planDone = dayBySource.get(n.lectureId)?.done ?? false;
      return {
        lectureId: n.lectureId,
        dayId,
        title: n.title,
        bestPct: dayId ? bestPctByDay.get(dayId) ?? null : null,
        xpEarned: dayId ? xpByDay.get(dayId) ?? null : null,
        doneByPlan: planDone && (!dayId || !bestPctByDay.has(dayId)),
        failedAttempts: dayId ? failedCountByDay.get(dayId) ?? 0 : 0,
        lastFailedPct: dayId ? lastFailedPctByDay.get(dayId) ?? null : null,
      };
    }
    const dayId = workspaceDayByLecture.get(n.lectureId) ?? null;
    return {
      lectureId: n.lectureId,
      dayId,
      title: n.title,
      bestPct: dayId ? bestPctByDay.get(dayId) ?? null : null,
      xpEarned: dayId ? xpByDay.get(dayId) ?? null : null,
      failedAttempts: dayId ? failedCountByDay.get(dayId) ?? 0 : 0,
      lastFailedPct: dayId ? lastFailedPctByDay.get(dayId) ?? null : null,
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

  const boss = bossState(levelsTotal > 0 && levelsDone === levelsTotal, quizDayDone || simSessionDone);

  /* ── ٥) حلقة التشخيص — قرار ماجيك لكل محاضرة من آخر جلسة مكتملة ── */
  let diagnostic: DiagnosticVerdict | null = null;
  const diagSession = (diagRes.data?.[0] ?? null) as {
    id: string;
    result: unknown;
    score_percentage: number | null;
  } | null;
  if (diagSession) {
    try {
      // مصدر كل سؤال — جدول مفتاح الإجابات بيتقرأ بعميل الخدمة بس
      // (نفس عقد مسار submit) — إحنا محتاجين lecture بس، مفيش مفتاح يتنقل.
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const admin = createServiceClient();
      const { data: questionRows } = await admin
        .from("ai_diagnostic_questions")
        .select("id, source_lecture_id")
        .eq("session_id", diagSession.id);
      const lectureByQuestion = new Map(
        ((questionRows ?? []) as Array<{ id: string; source_lecture_id: string | null }>).map((q) => [
          q.id,
          q.source_lecture_id,
        ])
      );
      // result = breakdown من الـRPC: [{question_id, is_correct}]
      const breakdown = Array.isArray(diagSession.result)
        ? (diagSession.result as Array<{ question_id?: unknown; is_correct?: unknown }>)
        : [];
      diagnostic = diagnosticVerdict(
        breakdown
          .filter((b) => typeof b.question_id === "string" && typeof b.is_correct === "boolean")
          .map((b) => ({
            lectureId: lectureByQuestion.get(b.question_id as string) ?? null,
            isCorrect: b.is_correct as boolean,
          }))
      );
    } catch (diagErr) {
      console.warn("journey diagnostic verdict failed (متجاهَل):", diagErr);
    }
  }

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
    boss,
    hasDiagnostic: (diagRes.data?.length ?? 0) > 0,
    diagnostic,
    completedToday: activityDates.includes(today),
  };
}
