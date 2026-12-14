/* ======================================================================
   🎮 خريطة الرحلة — لعبة زنقة الفاينل — /final-survival/journey/[planId]
   ----------------------------------------------------------------------
   رحلة المادة كلعبة: مستويات متتابعة (كل محاضرة مستوى) بشخصية ماجيك،
   نجوم من أفضل درجة اختبار حقيقية، XP من الممنوح فعليًا، Streak من سجل
   النشاط، Badges مشتقة، وFinal Boss (الامتحان النهائي) بيتفتح بعد آخر
   مستوى فقط.

   القواعد:
   • المستوى يفتح بعد اجتياز اللي قبله (نجاح ≥60% — الحكم السيرفر).
   • مفيش قلوب ولا عقاب — القفل ترتيب تعلم بس.
   • صفر بيانات وهمية: كل رقم من مصدره الحقيقي (lib/journey-game.ts —
     pure ومُختبَر). فتح الدرس لا يُحسب إنجازًا.
   ====================================================================== */

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageShell } from "@/app/dashboard/components/PageShell";
import {
  fetchAllExamPlans,
  todayISO,
  relativeDayLabel,
  toArabicNum,
  diffDaysISO,
} from "@/lib/exam-plans";
import { buildLibraryLectureNodes, type JourneyLectureNode } from "@/lib/journey";
import {
  buildGameLevels,
  bossState,
  bossMagicLine,
  journeyBadges,
  journeyXp,
  streakFromDates,
  type GameLevelInput,
  type BossState,
} from "@/lib/journey-game";
import { magicMood } from "@/lib/magic/mood";
import { STUDY_DAY_XP_REWARD } from "@/lib/shop/economy";
import { weekWindowStart } from "@/lib/weekly-report";

export const metadata: Metadata = {
  title: "خريطة الرحلة — زنقة الفاينل ⚡",
  description: "رحلتك كمستويات لعبة: كل محاضرة مستوى، وآخرها Final Boss.",
};

/* ═══════════════════════════ ستايل اللعبة ═══════════════════════════ */

/** كور Duolingo: كل مستوى كورة دارية جواها عنوان الدرس. */
const ORB_ROW = 150; // ارتفاع صف المستوى — المسار متبني عليه
/** مواقع الكور على المسار المتعرج (٪ من العرض): وسط ← يمين ← شمال. */
const ORB_X = [50, 18, 82];

const ORB_STYLE = {
  done: {
    ring: "border-emerald-500 bg-emerald-500/15",
    text: "text-emerald-300 dark:text-emerald-400",
    chip: "bg-emerald-500 text-white",
  },
  current: {
    ring: "border-amber-400 bg-amber-400/15",
    text: "text-amber-300 dark:text-amber-300",
    chip: "bg-amber-400 text-ink",
    glow: "shadow-[0_0_26px_rgba(251,191,36,0.5)]",
  },
  locked: {
    ring: "border-rule bg-paper-2",
    text: "text-ink-soft/80",
    chip: "bg-paper-3 text-ink-soft",
  },
} as const;

function Stars({ count }: { count: number }) {
  return (
    <span className="tracking-tight" aria-label={`${toArabicNum(count)} من 3 نجوم`}>
      {[1, 2, 3].map((s) => (
        <span key={s} aria-hidden className={s <= count ? "text-amber-400" : "text-ink-soft/30"}>
          ★
        </span>
      ))}
    </span>
  );
}

/* ═══════════════════════════ الصفحة ═══════════════════════════ */

export default async function JourneyPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/final-survival/journey/${planId}`);

  const plansResult = await fetchAllExamPlans(supabase, user.id);
  const plan = plansResult.data?.find((p) => p.id === planId);

  if (!plan) {
    return (
      <PageShell eyebrow="زنقة الفاينل ⚡" title="الرحلة مش موجودة">
        <div className="mx-auto max-w-md rounded-2xl border border-rule bg-paper-2 p-8 text-center space-y-3">
          <p className="text-3xl" aria-hidden>🗺️</p>
          <p className="text-sm text-ink-soft leading-relaxed">
            مفيش خطة بالمعرف ده في رحلتك — يمكن اتحدثت أو اتعملها إعادة تخطيط.
          </p>
          <Link
            href="/final-survival"
            className="inline-block rounded-xl bg-red-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-red-500 transition-colors"
          >
            رجوع للوحة الإنقاذ
          </Link>
        </div>
      </PageShell>
    );
  }

  const today = todayISO();
  const daysLeft = Math.max(0, diffDaysISO(today, plan.examDate));
  const isExamEve = daysLeft <= 2;

  /* ── ١) عناوين المحاضرات من السجلات الفعلية ── */
  const sourceIds = plan.days.flatMap((d) => [...d.lectureIds, ...d.documentIds]);
  const [lecturesRes, materialsRes] = sourceIds.length
    ? await Promise.all([
        supabase.from("lectures").select("id,title").in("id", sourceIds),
        supabase.from("materials").select("id,title").in("id", sourceIds),
      ])
    : [{ data: [] }, { data: [] }];
  const titles: Record<string, string> = {};
  for (const row of lecturesRes.data ?? []) titles[row.id] = row.title || "محاضرة";
  for (const row of materialsRes.data ?? []) titles[row.id] = row.title || "مستند";

  /* ── ٢) مستويات المحاضرات — من الخطة المربوطة أو مكتبة الطالب ── */
  // (أ) خطة مربوطة: أول يوم content بيغطي المحاضرة هو يوم درسها.
  const dayByLecture = new Map<string, { dayId: string; done: boolean }>();
  for (const d of plan.days) {
    if (d.kind !== "content") continue;
    for (const lectureId of d.lectureIds) {
      if (!dayByLecture.has(lectureId)) dayByLecture.set(lectureId, { dayId: d.id, done: d.isDone });
    }
  }
  const planLectureNodes: JourneyLectureNode[] = dayByLecture.size > 0
    ? [...dayByLecture.keys()].map((lectureId) => ({
        lectureId,
        title: titles[lectureId] ?? null,
        status: dayByLecture.get(lectureId)!.done ? "done" : "current",
        studyDate: null,
      }))
    : [];

  // (ب) fallback: مكتبة الطالب نفسها (خطة من غير محاضرات مربوطة).
  let libraryNodes: JourneyLectureNode[] = [];
  if (planLectureNodes.length === 0) {
    const { data: libRows } = await supabase
      .from("lectures")
      .select("id, title, status, workspace_day_id")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(60);
    const lib = ((libRows ?? []) as Array<{
      id: string; title: string | null; status: string; workspace_day_id: string | null;
    }>).map((r) => ({
      id: r.id, title: r.title, status: r.status, workspaceDayId: r.workspace_day_id,
    }));
    libraryNodes = buildLibraryLectureNodes(
      lib,
      new Set() // القفل والتقدم بيتحسبوا تبع درجات المحاولات تحت — مش من passedDays.
    );
  }

  const levelNodes = planLectureNodes.length > 0 ? planLectureNodes : libraryNodes;

  /* ── ٣) درجات و XP حقيقية لكل يوم درس ── */
  const lessonDayIds = levelNodes
    .map((n) =>
      planLectureNodes.length > 0
        ? dayByLecture.get(n.lectureId)?.dayId ?? null
        : null // مكتبة: workspace_day_id جاي من السجل — مش موجود هنا فبنستخدم الـ id كمرجع
    )
    .filter((id): id is string => id !== null);

  // مكتبة الطالب: يوم الدرس هو workspace_day_id في سجل المحاضرة.
  let workspaceDayByLecture = new Map<string, string>();
  if (planLectureNodes.length === 0 && levelNodes.length > 0) {
    const { data: wsRows } = await supabase
      .from("lectures")
      .select("id, workspace_day_id")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .limit(60);
    workspaceDayByLecture = new Map(
      ((wsRows ?? []) as Array<{ id: string; workspace_day_id: string | null }>)
        .filter((r) => r.workspace_day_id !== null)
        .map((r) => [r.id, r.workspace_day_id as string])
    );
  }
  const allDayIds = [
    ...lessonDayIds,
    ...levelNodes.map((n) => workspaceDayByLecture.get(n.lectureId) ?? null).filter((id): id is string => id !== null),
  ];
  const uniqueDayIds = [...new Set(allDayIds)];

  const [attemptsRes, daysRes, activityRes, simRes, diagRes] = await Promise.all([
    uniqueDayIds.length
      ? supabase
          .from("lesson_quiz_attempts")
          .select("day_id, score, total")
          .eq("user_id", user.id)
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
      .eq("user_id", user.id)
      .gt("tasks_completed", 0)
      .order("activity_date", { ascending: false })
      .limit(120),
    supabase
      .from("ai_diagnostic_sessions")
      .select("id")
      .eq("user_id", user.id)
      .eq("status", "completed")
      .eq("mode", "final_sim")
      .ilike("subject_name", plan.subject)
      .limit(1),
    supabase
      .from("ai_diagnostic_sessions")
      .select("id")
      .eq("user_id", user.id)
      .eq("status", "completed")
      .eq("mode", "diagnostic")
      .ilike("subject_name", plan.subject)
      .limit(1),
  ]);

  // أفضل نسبة ناجحة لكل يوم درس — مصدر النجوم الحقيقي.
  const bestPctByDay = new Map<string, number>();
  for (const a of (attemptsRes.data ?? []) as Array<{ day_id: string; score: number | null; total: number | null }>) {
    if (typeof a.score !== "number" || typeof a.total !== "number" || a.total <= 0) continue;
    const pct = Math.round((a.score / a.total) * 100);
    bestPctByDay.set(a.day_id, Math.max(bestPctByDay.get(a.day_id) ?? 0, pct));
  }
  // XP الفعلي الممنوح — من study_days (السيرفر هو اللي سجله).
  const xpByDay = new Map<string, number>();
  for (const d of (daysRes.data ?? []) as Array<{ id: string; xp_reward: number | null }>) {
    if (typeof d.xp_reward === "number") xpByDay.set(d.id, d.xp_reward);
  }

  /* ── ٤) بناء مستويات اللعبة (قفل متسلسل) ── */
  const levelInputs: GameLevelInput[] = levelNodes.map((n) => {
    if (planLectureNodes.length > 0) {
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

  const doneCount = levels.filter((l) => l.status === "done").length;
  const totalLevels = levels.length;
  const progressPct = totalLevels > 0 ? Math.round((doneCount / totalLevels) * 100) : 0;
  const xp = journeyXp(levels);

  /* ── ٥) Streak من سجل النشاط الحقيقي ── */
  const activityDates = ((activityRes.data ?? []) as Array<{ activity_date: string }>).map(
    (r) => r.activity_date
  );
  const streak = streakFromDates(activityDates, today);

  /* ── ٦) التشخيص والـ Final Boss ── */
  const hasDiagnostic = (diagRes.data?.length ?? 0) > 0;
  const quizDayDone = plan.days.some((d) => d.kind === "quiz" && d.isDone);
  const simSessionDone = (simRes.data?.length ?? 0) > 0;
  const allLevelsDone = totalLevels > 0 && doneCount === totalLevels;
  const boss = bossState(allLevelsDone, quizDayDone || simSessionDone);
  const badges = journeyBadges(doneCount, totalLevels, boss === "defeated");

  /* ── ٧) مزاج ماجيك على الخريطة ── */
  const { data: sessionRows } = await supabase
    .from("study_day_sessions")
    .select("active_seconds")
    .eq("user_id", user.id)
    .gte("started_at", weekWindowStart())
    .limit(200);
  const weekMinutes =
    ((sessionRows ?? []) as Array<{ active_seconds: number | null }>).reduce(
      (sum, r) => sum + (r.active_seconds ?? 0),
      0
    ) / 60;
  const journeyMood = magicMood({
    daysLeft,
    completedToday: streak > 0 && activityDates.includes(today) ? 1 : 0,
    overdueDays: levels.some((l) => l.status === "current" && isExamEve) ? 1 : 0,
    minutesThisWeek: weekMinutes,
    progressPct,
  });

  /* ── ٨) أيام المراجعة (Side Quests) ── */
  const sideQuests = plan.days
    .filter((d) => d.kind === "review")
    .map((d) => ({ dayId: d.id, title: d.title, studyDate: d.studyDate, done: d.isDone }));

  return (
    <PageShell
      eyebrow={`زنقة الفاينل ⚡ · ${relativeDayLabel(plan.examDate, today)}`}
      title={plan.subject}
      lede={`فاضل ${toArabicNum(daysLeft)} يوم على الامتحان · رحلتك بدأت — ${toArabicNum(doneCount)} من ${toArabicNum(totalLevels)} مستويات`}
      action={
        <>
          <Link
            href={`/final-survival/flashcards/${plan.id}`}
            className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-amber-400/60"
          >
            🃏 البطاقات
          </Link>
          <Link
            href="/final-survival"
            className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-amber-400/60"
          >
            ← لوحة الإنقاذ
          </Link>
        </>
      }
    >
      {/* ── شريط الإحصائيات: XP · Streak · التقدم ── */}
      <section className="rounded-2xl border border-rule bg-paper-2 p-4" aria-label="إحصائيات الرحلة">
        <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
          <span className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-amber-600 dark:text-amber-300">
            ⚡ <span className="ltr-num tnum">{toArabicNum(xp)}</span> XP
          </span>
          <span className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-red-600 dark:text-red-400">
            🔥 <span className="ltr-num tnum">{toArabicNum(streak)}</span> يوم
          </span>
          <span className="rounded-xl border border-rule bg-paper px-3 py-1.5 text-ink">
            🏅 <span className="ltr-num tnum">{toArabicNum(doneCount)}/{toArabicNum(totalLevels)}</span> مستوى
          </span>
        </div>
        <div className="meter mt-3" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100} aria-label={`تقدم رحلة ${plan.subject}`}>
          <div className="meter-fill bg-amber-400" style={{ width: `${progressPct}%` }} />
        </div>
      </section>

      {/* ── ماجيك على الخريطة ── */}
      <section className="sheet-card p-4 flex items-start gap-3" aria-label={`ماجيك — ${journeyMood.kind}`}>
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-red-500 to-amber-500 text-xl" aria-hidden>
          {journeyMood.emoji}
        </span>
        <div className="min-w-0">
          <p className="mono text-[10px] font-bold text-ink-soft">ماجيك 🪄</p>
          <p className="text-sm leading-relaxed text-ink">{journeyMood.message}</p>
        </div>
      </section>

      {/* ── الشارات ── */}
      {badges.some((b) => b.earned) && (
        <section className="flex flex-wrap gap-2" aria-label="الشارات المكتسبة">
          {badges.filter((b) => b.earned).map((b) => (
            <span key={b.key} className="rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-600 dark:text-amber-300">
              {b.emoji} {b.label}
            </span>
          ))}
        </section>
      )}

      {/* ── ليلة الامتحان ── */}
      {isExamEve && (
        <section className="rounded-2xl border border-red-500/30 bg-red-500/5 p-4" aria-label="وضع ليلة الامتحان">
          <p className="mono text-[11px] font-bold text-red-600 dark:text-red-400">🌙 وضع ليلة الامتحان</p>
          <p className="mt-1 text-sm text-ink leading-relaxed">
            الامتحان قريب جدًا — راجع زتونة كل محاضرة، والـ Final Boss (المحاكاة النهائية) هو أولويتك.
          </p>
        </section>
      )}

      {/* ── التشخيص: عقدة التأسيس ── */}
      <ol className="m-0 mt-2 list-none space-y-0 p-0" aria-label="مسار الرحلة">
        <li className="relative pb-5">
          <div className={`flex items-center gap-3 rounded-xl border p-3 ${hasDiagnostic ? "border-emerald-500/25 bg-emerald-500/[0.04]" : "border-rule bg-paper-2"}`}>
            <span className={`grid size-10 shrink-0 place-items-center rounded-full border font-bold ${hasDiagnostic ? "border-emerald-500 bg-emerald-500/15 text-emerald-400" : "border-amber-400 bg-amber-400/15 text-amber-300"}`} aria-hidden>
              {hasDiagnostic ? "✓" : "🎯"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-sm text-ink">التشخيص</p>
              <p className="text-xs text-ink-soft">{hasDiagnostic ? "خلصت — نقاط ضعفك مسجلة والتدريب مبني عليها." : "امتحان قصير يحدد مستواك — بيوجّه كل اللي جاي."}</p>
            </div>
            {!hasDiagnostic && (
              <Link href="/diagnostic" className="shrink-0 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-500 transition-colors">
                ابدأ ←
              </Link>
            )}
          </div>
        </li>

        {/* ── مستويات المحاضرات: مسار Duolingo بكور دارية ── */}
        {levels.length > 0 && (
          <li className="relative" style={{ height: levels.length * ORB_ROW }} aria-label="مسار المستويات">
            {/* المسار المتعرج بين الكور */}
            <svg
              className="absolute inset-0 h-full w-full"
              viewBox={`0 0 100 ${levels.length * ORB_ROW}`}
              preserveAspectRatio="none"
              aria-hidden
            >
              <polyline
                points={levels
                  .map((_, i) => `${ORB_X[i % ORB_X.length]},${i * ORB_ROW + ORB_ROW / 2}`)
                  .join(" ")}
                fill="none"
                stroke="currentColor"
                className="text-amber-400/35"
                strokeWidth={3}
                strokeDasharray="1 11"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {levels.map((level, i) => {
              const style = ORB_STYLE[level.status];
              const href = `/workspace/lesson/${level.lectureId}`;
              const title = level.title ?? "بلا عنوان — الملف لسه بيتعالج";
              const orbInner = (
                <>
                  {level.status === "done" && <span className="block text-xl leading-none" aria-hidden>✓</span>}
                  {level.status === "locked" && <span className="block text-lg leading-none" aria-hidden>🔒</span>}
                  <span className="mt-1 line-clamp-2 text-[11.5px] font-extrabold leading-tight">{title}</span>
                </>
              );
              return (
                <div
                  key={level.lectureId}
                  className="absolute w-44 -translate-x-1/2"
                  style={{
                    top: i * ORB_ROW,
                    height: ORB_ROW,
                    left: `${ORB_X[i % ORB_X.length]}%`,
                  }}
                >
                  <div className="relative flex h-full flex-col items-center justify-center">
                    {/* فقاعة البدء فوق المستوى الحالي — زي Duolingo */}
                    {level.status === "current" && (
                      <span
                        className="animate-bounce absolute -top-2 z-10 whitespace-nowrap rounded-xl border border-amber-400/60 bg-paper px-3 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300 shadow-md"
                        dir="rtl"
                      >
                        ابدأ التحدي ⚡ +<span className="ltr-num tnum">{toArabicNum(STUDY_DAY_XP_REWARD)}</span> XP
                      </span>
                    )}

                    {/* الكورة — عنوان الدرس جواها */}
                    {level.status === "locked" ? (
                      <div
                        role="img"
                        aria-label={`مستوى ${level.number}: ${title} — مقفول`}
                        title={title}
                        className={`relative grid size-28 place-items-center rounded-full border-4 p-2 text-center ${style.ring} ${style.text}`}
                      >
                        <span className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full text-[10px] font-extrabold ltr-num" aria-hidden>
                          {toArabicNum(level.number)}
                        </span>
                        {orbInner}
                      </div>
                    ) : (
                      <Link
                        href={href}
                        aria-label={`مستوى ${level.number}: ${title}${level.status === "done" ? " — مكتمل" : " — الحالي"}`}
                        title={title}
                        className={`relative grid size-28 place-items-center rounded-full border-4 p-2 text-center transition hover:scale-105 ${style.ring} ${style.text} ${"glow" in style && style.glow ? style.glow : ""}`}
                      >
                        <span className={`absolute -right-1 -top-1 grid size-6 place-items-center rounded-full text-[10px] font-extrabold ltr-num ${style.chip}`} aria-hidden>
                          {toArabicNum(level.number)}
                        </span>
                        {orbInner}
                      </Link>
                    )}

                    {/* النجوم والإتقان تحت الكورة المكتملة */}
                    {level.status === "done" && (
                      <>
                        <Stars count={level.stars} />
                        {level.bestPct !== null && (
                          <span className="mono text-[10px] text-emerald-600 dark:text-emerald-400">
                            إتقان <span className="ltr-num tnum">{toArabicNum(level.bestPct)}%</span>
                          </span>
                        )}
                      </>
                    )}
                    {level.status === "locked" && (
                      <span className="mono text-[10px] text-ink-soft">مقفول — كمّل اللي قبله</span>
                    )}
                  </div>
                </div>
              );
            })}
          </li>
        )}

        {/* ── Side Quests: أيام المراجعة ── */}
        {sideQuests.map((q) => (
          <li key={q.dayId} className="relative pb-5">
            <Link
              href={`/lesson/${q.dayId}`}
              className={`flex items-center gap-3 rounded-xl border p-3 transition ${q.done ? "border-emerald-500/25 bg-emerald-500/[0.04]" : "border-rule bg-paper-2 hover:border-amber-400/50"}`}
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full border text-sm" aria-hidden>
                {q.done ? "✅" : "🛡️"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="mono text-[10px] font-bold text-ink-soft">مهمة إضافية</p>
                <p className="truncate text-sm font-bold text-ink">{q.title}</p>
              </div>
              <span className="shrink-0 mono text-[10px] text-ink-soft">{relativeDayLabel(q.studyDate, today)}</span>
            </Link>
          </li>
        ))}

        {/* ── 🏆 FINAL BOSS ── */}
        <BossCard state={boss} doneCount={doneCount} totalLevels={totalLevels} />
      </ol>

      {/* ── تنبيه خطة من غير محاضرات ومكتبة فاضية ── */}
      {totalLevels === 0 && plan.days.some((d) => d.kind === "content") && (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2" aria-label="خطة من غير محاضرات مربوطة">
          <p className="mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
            🔗 الرحلة دي من غير محاضرات مربوطة
          </p>
          <p className="text-sm text-ink leading-relaxed">
            اعتمد خطة جديدة واربط محاضراتك — كل محاضرة هتبقى مستوى على الخريطة دي.
          </p>
          <Link href="/exams/prep" className="inline-block rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-500 transition-colors">
            اعتمد خطة جديدة بمحاضراتك
          </Link>
        </section>
      )}
      {totalLevels === 0 && !plan.days.some((d) => d.kind === "content") && (
        <section className="rounded-2xl border border-rule bg-paper-2 p-5 text-center space-y-2">
          <p className="text-2xl" aria-hidden>📚</p>
          <p className="text-sm text-ink-soft leading-relaxed">الخطة دي مفيهاش مستويات محاضرات — ارفع محاضراتك للمكتبة وستظهر هنا كمستويات.</p>
        </section>
      )}
    </PageShell>
  );
}

/* ═══════════════════════════ FINAL BOSS ═══════════════════════════ */

function BossCard({ state, doneCount, totalLevels }: { state: BossState; doneCount: number; totalLevels: number }) {
  const style =
    state === "defeated"
      ? "border-amber-400/60 bg-gradient-to-b from-amber-400/10 to-transparent"
      : state === "unlocked"
        ? "border-red-500/60 bg-gradient-to-b from-red-500/10 to-transparent shadow-[0_0_28px_rgba(220,38,38,0.25)]"
        : "border-rule bg-paper-2 opacity-80";
  return (
    <li className="pt-2">
      <div className={`rounded-2xl border-2 p-5 text-center space-y-3 ${style}`} aria-label={`الامتحان النهائي — ${state}`}>
        <p className="mono text-[11px] font-bold text-red-600 dark:text-red-400">
          {state === "defeated" ? "🏆 FINAL BOSS — مهزوم" : state === "unlocked" ? "👑 FINAL BOSS UNLOCKED" : "🔒 FINAL BOSS"}
        </p>
        <h2 className="font-display font-extrabold text-lg text-ink">الامتحان النهائي الشامل</h2>
        <p className="text-sm text-ink-soft leading-relaxed">{bossMagicLine(state)}</p>
        {state === "locked" && (
          <p className="mono text-[11px] text-ink-soft">
            <span className="ltr-num tnum">{toArabicNum(doneCount)}/{toArabicNum(totalLevels)}</span> مستويات — كمّل الباقي عشان يفتح.
          </p>
        )}
        {state === "unlocked" && (
          <Link
            href="/diagnostic?mode=sim"
            className="inline-block rounded-xl bg-red-600 px-6 py-3 text-sm font-extrabold text-white shadow-[0_0_20px_rgba(220,38,38,0.45)] hover:bg-red-500 transition-colors"
          >
            ⚡ ابدأ الامتحان النهائي
          </Link>
        )}
        {state === "defeated" && (
          <Link
            href="/diagnostic?mode=sim"
            className="inline-block rounded-xl border border-amber-400/60 px-6 py-3 text-sm font-extrabold text-amber-600 dark:text-amber-300 hover:bg-amber-400/10 transition-colors"
          >
            🏆 شوف تقرير الجاهزية
          </Link>
        )}
      </div>
    </li>
  );
}
