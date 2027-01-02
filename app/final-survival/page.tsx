/* ======================================================================
   ⚡ زنقة الفاينل — /final-survival
   ----------------------------------------------------------------------
   لوحة الإنقاذ: كل المواد النشطة مرتبة بالخطورة (الوقت المتبقي)، ومهمة
   النهاردة لكل مادة تفتح مساحة الدرس مباشرة، ووضع ليلة الامتحان للمواد
   الحرجة.

   Server Component بالكامل — صفر JS كلاينت: الصفحة قراءة وروابط فقط
   (التفاعل — تعليم اليوم منجز — عايش في كارت الداشبورد). منطق الخطورة
   والترتيب والجاهزية في lib/final-survival.ts (pure ومُختبَر).
   ====================================================================== */

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageShell } from "@/app/dashboard/components/PageShell";
import {
  fetchSurvivalPlans,
  toExamDataError,
  todayISO,
  relativeDayLabel,
  toArabicNum,
} from "@/lib/exam-plans";
import {
  survivalOverview,
  diagnosticSignals,
  signalVerdict,
  RISK_LABEL,
  normalizeSubjectKey,
  type SurvivalSubject,
} from "@/lib/final-survival";
import { academicRisk, examReadiness } from "@/lib/academic-risk";
import { buildLectureMastery } from "@/lib/lecture-evidence";
import { weeklyReport, weekWindowStart, weekWindowStartDate } from "@/lib/weekly-report";
import { DaySourceChips } from "@/components/exams/DaySourceChips";
import { buildJourneyPhases } from "@/lib/journey";
import { magicMood } from "@/lib/magic/mood";
import { DAY_KIND_LABEL } from "@/lib/exam-intent";
import { RescueOnboarding } from "./components/RescueOnboarding";

export const metadata: Metadata = {
  title: "زنقة الفاينل — Magicly",
  description:
    "مهما كنت متأخر في المنهج — كل يوم تعمل إيه، وتذاكر إزاي، وتختبر نفسك، وتستغل الوقت اللي باقي بأفضل شكل ممكن.",
};

/** عناوين كل مصادر كل الخطط — استعلامان فقط مهما كان العدد. */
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

/** لون شارة الخطورة — أحمر للحرج، أصفر للضغط، هادي للعادي. */
const RISK_BADGE: Record<SurvivalSubject["risk"], string> = {
  critical: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30",
  pressure: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
  normal: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
};

export default async function FinalSurvivalPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/final-survival");

  const today = todayISO();
  const plansResult = await fetchSurvivalPlans(supabase, user.id, today);

  if (plansResult.error) {
    // الجداول الناقصة مش سبب نكسر الصفحة — نفس رسالة «شغّل الملف» الموجّهة.
    return (
      <PageShell eyebrow="زنقة الفاينل ⚡" title="لوحة الإنقاذ" lede={toExamDataError(plansResult.error).message}>
        <div />
      </PageShell>
    );
  }

  const overview = survivalOverview(plansResult.data, today);
  const titles = await fetchSourceTitles(
    supabase,
    overview.subjects.flatMap((s) => s.plan.days.flatMap((d) => [...d.lectureIds, ...d.documentIds]))
  );

  // 📊 التقرير الأسبوعي — آخر 7 أيام من مصادرها الحقيقية (Pure في lib/weekly-report.ts).
  const weekAgoIso = weekWindowStart();
  const weekStartIso = weekWindowStartDate();
  const [weekSessions, weekAttempts, weekDaysDone] = await Promise.all([
    supabase
      .from("study_day_sessions")
      .select("started_at, active_seconds, status")
      .eq("user_id", user.id)
      .gte("started_at", weekAgoIso)
      .limit(200),
    supabase
      .from("lesson_quiz_attempts")
      .select("score, total, passed, status, completed_at")
      .eq("user_id", user.id)
      .in("status", ["passed", "failed"])
      .gte("completed_at", weekAgoIso)
      .limit(200),
    overview.subjects.length > 0
      ? supabase
          .from("exam_plan_days")
          .select("id", { count: "exact", head: true })
          .in(
            "plan_id",
            overview.subjects.map((s) => s.plan.id)
          )
          .eq("is_done", true)
          .gte("study_date", weekStartIso)
      : Promise.resolve({ count: 0 }),
  ]);
  const weekReport = weeklyReport(
    {
      sessions: ((weekSessions.data ?? []) as Array<{ started_at: string; active_seconds: number; status: string }>).map(
        (r) => ({ startedAt: r.started_at, activeSeconds: r.active_seconds, status: r.status })
      ),
      attempts: ((weekAttempts.data ?? []) as Array<{ score: number | null; total: number | null; passed: boolean | null; completed_at: string }>).map(
        (r) => ({
          passed: Boolean(r.passed),
          scorePct: r.total && r.total > 0 && typeof r.score === "number" ? Math.round((r.score / r.total) * 100) : null,
          completedAt: r.completed_at,
        })
      ),
      daysCompleted: typeof weekDaysDone.count === "number" ? weekDaysDone.count : 0,
    },
    new Date()
  );

  // 🎭 مزاج ماجيك — من بيانات حقيقية: خلّص النهاردة؟ متأخر؟ مذاكر أسبوعه؟
  const { count: doneTodayCount } = overview.subjects.length
    ? await supabase
        .from("exam_plan_days")
        .select("id", { count: "exact", head: true })
        .in(
          "plan_id",
          overview.subjects.map((s) => s.plan.id)
        )
        .eq("is_done", true)
        .eq("study_date", today)
    : { count: 0 };
  const maxOverdue = overview.subjects.reduce((max, s) => {
    const task = s.todaysTask;
    if (!task || task.isDone) return max;
    const late = Math.max(0, Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${task.studyDate}T00:00:00Z`).getTime()) / 86400000));
    return Math.max(max, late);
  }, 0);
  const avgProgress =
    overview.subjects.length > 0
      ? Math.round(overview.subjects.reduce((sum, s) => sum + s.progress, 0) / overview.subjects.length)
      : 0;
  const mood = magicMood({
    daysLeft: overview.nearest?.daysLeft ?? null,
    completedToday: typeof doneTodayCount === "number" ? doneTodayCount : 0,
    overdueDays: maxOverdue,
    minutesThisWeek: weekReport.minutesStudied,
    progressPct: avgProgress,
  });

  // تقرير الجاهزية — قياسات التشخيص المكتملة (أحدث أولاً) جنب تقدم الخطة.
  // تشخيص AI فقط — المحاكاة النهائية (final_sim) ليها مؤشرها المستقل تحت.
  const { data: diagRows } = await supabase
    .from("ai_diagnostic_sessions")
    .select("subject_name, score_percentage")
    .eq("user_id", user.id)
    .eq("status", "completed")
    .eq("mode", "diagnostic")
    .order("completed_at", { ascending: false })
    .limit(200);
  const signals = diagnosticSignals(
    ((diagRows ?? []) as Array<{ subject_name: string; score_percentage: number | null }>).map(
      (r) => ({
        subjectName: r.subject_name,
        scorePercentage: r.score_percentage,
      })
    ),
    overview.subjects.map((s) => s.plan.subject)
  );
  const signalsBySubject = new Map(signals.map((s) => [s.subject, s]));

  // 🎬 آخر محاكاة نهائية مكتملة لكل مادة — مؤشر exam_performance في الجاهزية.
  const { data: simRows } = await supabase
    .from("ai_diagnostic_sessions")
    .select("subject_name, score_percentage")
    .eq("user_id", user.id)
    .eq("status", "completed")
    .eq("mode", "final_sim")
    .order("completed_at", { ascending: false })
    .limit(100);
  const mockBySubject = new Map<string, number>();
  for (const row of (simRows ?? []) as Array<{ subject_name: string; score_percentage: number | null }>) {
    const key = normalizeSubjectKey(row.subject_name);
    const score = typeof row.score_percentage === "number" ? Math.round(row.score_percentage) : null;
    if (key && score !== null && !mockBySubject.has(key)) mockBySubject.set(key, score);
  }

  // 🚨 Phase 4 — محرك المخاطر + الجاهزية: نفس أدلة الإتقان لمسار التوزيع
  // التكيفي (lib/lecture-evidence.ts) — فشل أي مادة ما يوقفش الباقي.
  const riskPerSubject = new Map<string, ReturnType<typeof academicRisk>>();
  const readinessPerSubject = new Map<string, ReturnType<typeof examReadiness>>();
  const weakLectureIdsPerSubject = new Map<string, string[]>();
  await Promise.all(
    overview.subjects.map(async (s) => {
      try {
        const { mastery } = await buildLectureMastery(supabase, user.id, s.plan);
        const overdueDays = s.plan.days.filter((d) => !d.isDone && d.studyDate < today).length;
        const weakLectures = mastery.filter((m) => m.need === "extra_training");
        const weakTitles = weakLectures.map((m) => titles[m.lectureId] ?? "محاضرة");
        weakLectureIdsPerSubject.set(
          s.plan.id,
          weakLectures.slice(0, 2).map((m) => m.lectureId)
        );
        riskPerSubject.set(
          s.plan.id,
          academicRisk({
            daysLeft: s.daysLeft,
            progressPct: s.progress,
            overdueDays,
            mastery,
            weakTitles,
          })
        );
        readinessPerSubject.set(
          s.plan.id,
          examReadiness({
            coveragePct: s.progress,
            mastery,
            mockScorePct: mockBySubject.get(normalizeSubjectKey(s.plan.subject)) ?? null,
            weakTitles,
          })
        );
      } catch (e) {
        console.warn("final-survival: risk/readiness failed for subject (متجاهَل):", e);
      }
    })
  );

  return (
    <PageShell
      eyebrow="زنقة الفاينل ⚡"
      title={
        overview.subjects.length > 0
          ? `فاضل ${toArabicNum(overview.nearest!.daysLeft)} يوم على أول امتحان`
          : "لوحة الإنقاذ"
      }
      lede={
        overview.subjects.length > 0
          ? `${toArabicNum(overview.subjects.length)} مواد في الزنقة · ${toArabicNum(overview.totalLectures)} محاضرات · جاهزية ${overview.readiness}%`
          : "مهما كنت متأخر — Magicly هتساعدك تعرف تعمل إيه كل يوم، وتذاكر إزاي، وتختبر نفسك."
      }
      action={
        <>
          <Link
            href="/study-day"
            className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-emerald-500/50"
          >
            ⏱️ يوم مذاكرتي
          </Link>
          <Link
            href="/exams/prep"
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
          >
            + زوّد مادة
          </Link>
        </>
      }
    >
      <RescueOnboarding hasExistingPlans={overview.subjects.length > 0} />
      {/* 🎭 مزاج ماجيك — بيتذاكر معاك: مبسوط لما تخلّص، وقلق لما تتأخر */}
      {overview.subjects.length > 0 && (
        <section
          className="sheet-card p-4 flex items-start gap-3"
          aria-label={`مزاج ماجيك — ${mood.kind}`}
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-xl" aria-hidden>
            {mood.emoji}
          </span>
          <div className="min-w-0">
            <p className="mono text-[10px] font-bold text-ink-soft">ماجيك 🪄</p>
            <p className="text-sm leading-relaxed text-ink">{mood.message}</p>
          </div>
        </section>
      )}

      {overview.subjects.length === 0 ? (
        <div className="mx-auto max-w-lg rounded-2xl border border-rule bg-paper-2 p-8 text-center space-y-3">
          <p className="text-3xl" aria-hidden>⚡</p>
          <h2 className="font-display font-extrabold text-lg text-ink">لسه مفيش مواد في الزنقة</h2>
          <p className="text-sm text-ink-soft leading-relaxed">
            سجّل مادتك وموعد امتحانك، وارفع محاضراتك — وهنبنى لك خطة يومية تراجعها وتعتمدها، وكل مهمة تفتح مساحة الدرس مباشرة.
          </p>
          <Link
            href="/exams/prep"
            className="inline-block rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
          >
            ابدأ رحلتك
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {overview.subjects.map((s) => {
            const isExamDay = s.daysLeft === 0;
            return (
              <section
                key={s.plan.id}
                className="sheet-card p-5 space-y-3"
                aria-label={`${s.plan.subject} — ${RISK_LABEL[s.risk]}`}
              >
                {/* الترويسة: المادة + الخطورة + العد */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-display font-extrabold text-base text-ink truncate">
                        {s.plan.subject}
                      </h3>
                      <span className={`rounded-full border px-2 py-0.5 mono text-[10px] ${RISK_BADGE[s.risk]}`}>
                        {RISK_LABEL[s.risk]}
                      </span>
                    </div>
                    <p className="mono mt-0.5 text-[11px] text-ink-soft">
                      {toArabicNum(s.doneDays)}/{toArabicNum(s.totalDays)} أيام ·{" "}
                      {toArabicNum(s.lectureCount)} محاضرات
                    </p>
                  </div>
                  <div className="text-center shrink-0">
                    <p className={`font-display font-extrabold text-2xl leading-none ltr-num ${isExamDay ? "text-red-500" : "text-ink"}`}>
                      {isExamDay ? "!" : toArabicNum(s.daysLeft)}
                    </p>
                    <p className="mono mt-1 text-[10px] text-ink-soft">
                      {isExamDay ? "النهاردة" : s.daysLeft === 1 ? "يوم" : "أيام"}
                    </p>
                  </div>
                </div>

                {/* التقدم */}
                <div className="meter" role="progressbar" aria-valuenow={s.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`تقدم ${s.plan.subject}`}>
                  <div className="meter-fill bg-ink" style={{ width: `${s.progress}%` }} />
                </div>

                {/* 🎮 رحلة اللعبة + 🃏 البطاقات */}
                <div className="flex items-center gap-2 flex-wrap">
                  <Link
                    href={`/final-survival/journey/${s.plan.id}`}
                    className="inline-flex items-center gap-1.5 self-start rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 mono text-[11px] font-bold text-red-600 dark:text-red-400 transition hover:bg-red-500/20"
                  >
                    <span aria-hidden>🎮</span> ابدأ الرحلة
                  </Link>
                  <Link
                    href={`/final-survival/flashcards/${s.plan.id}`}
                    className="inline-flex items-center gap-1.5 self-start rounded-full border border-rule bg-paper-2 px-3 py-1 mono text-[11px] font-bold text-ink transition hover:border-emerald-500/50 hover:bg-marker/10"
                  >
                    <span aria-hidden>🃏</span> البطاقات
                  </Link>
                </div>

                {/* 🪜 سلم الدروس — كل محاضرة مستوى بروابطها: مكتمل ✓ / جارية ▶ / لم تبدأ.
                    خطة من غير محاضرات مربوطة (قديمة) ⇒ السلم بيقع على أيام الخطة نفسها. */}
                {(() => {
                  const signal = signalsBySubject.get(s.plan.subject);
                  const phases = buildJourneyPhases({
                    plan: s.plan,
                    today,
                    titles,
                    hasDiagnostic: signal?.latest !== null && signal?.latest !== undefined,
                  });
                  const lectures = phases.find((p) => p.key === "lectures")?.lectures ?? [];
                  // fallback: الخطط القديمة اللي lecture_ids فاضية — أيام المحتوى هي الدروس.
                  const dayLadder = s.plan.days
                    .filter((d) => d.kind === "content")
                    .map((d) => ({
                      key: d.id,
                      href: `/lesson/${d.id}`,
                      title: d.title,
                      done: d.isDone,
                      current: !d.isDone && d.studyDate <= today,
                    }));
                  if (lectures.length === 0 && dayLadder.length === 0) return null;
                  const usingDays = lectures.length === 0;
                  const shown = (usingDays ? dayLadder : lectures.map((n) => ({
                    key: n.lectureId,
                    href: `/workspace/lesson/${n.lectureId}`,
                    title: n.title ?? "محاضرة بلا عنوان",
                    done: n.status === "done",
                    current: n.status === "current",
                  }))).slice(0, 14);
                  const total = usingDays ? dayLadder.length : lectures.length;
                  const rest = Math.max(0, total - shown.length);
                  return (
                    <div className="flex items-center gap-1.5 flex-wrap" aria-label={`سلم دروس ${s.plan.subject}`}>
                      {shown.map((n) => (
                        <Link
                          key={n.key}
                          href={n.href}
                          title={n.title}
                          className={`grid size-7 place-items-center rounded-lg border text-[11px] font-bold transition ${
                            n.done
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                              : n.current
                                ? "border-marker bg-marker text-[var(--on-accent)] hover:opacity-90"
                                : "border-rule bg-paper-2 text-ink-soft hover:text-ink hover:border-rule-strong"
                          }`}
                        >
                          {n.done ? "✓" : n.current ? "▶" : ""}
                        </Link>
                      ))}
                      {rest > 0 && (
                        <Link
                          href={`/final-survival/journey/${s.plan.id}`}
                          className="mono text-[10px] text-ink-soft hover:text-ink transition-colors"
                        >
                          +{toArabicNum(rest)} في الخريطة
                        </Link>
                      )}
                    </div>
                  );
                })()}

                {/* 📊 قياس التشخيص — رقم صادق جنب تقدم الخطة */}
                {(() => {
                  const signal = signalsBySubject.get(s.plan.subject);
                  if (!signal) return null;
                  return (
                    <div className="flex items-center gap-2 flex-wrap text-[11px]">
                      <span className="mono text-ink-soft">
                        📊 آخر تشخيص:{" "}
                        {signal.latest !== null ? (
                          <span className={`font-bold ltr-num ${signal.weak ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                            {toArabicNum(Math.round(signal.latest))}%
                          </span>
                        ) : (
                          <span className="text-ink-soft">مفيش</span>
                        )}
                      </span>
                      <span className="text-ink-soft leading-relaxed">{signalVerdict(signal)}</span>
                      <Link
                        href="/diagnostic"
                        className="rounded-full border border-rule bg-paper-2 px-2 py-0.5 mono text-[10px] text-ink-soft hover:text-ink hover:border-rule-strong transition-colors"
                      >
                        قيس مستواك
                      </Link>
                    </div>
                  );
                })()}

                {/* 🚨 Phase 4 — محرك المخاطر: مستوى حقيقي + أسباب + إجراء محدد */}
                {(() => {
                  const risk = riskPerSubject.get(s.plan.id);
                  if (!risk || risk.level === "stable") return null;
                  const high = risk.level === "high";
                  const weakIds = weakLectureIdsPerSubject.get(s.plan.id) ?? [];
                  return (
                    <div className={`rounded-[var(--r-sm)] border p-3 space-y-1.5 ${high ? "border-red-500/30 bg-red-500/5" : "border-amber-500/30 bg-amber-500/5"}`}>
                      <p className={`mono text-[11px] font-bold ${high ? "text-red-600 dark:text-red-400" : "text-amber-600 dark:text-amber-400"}`}>
                        {high ? "🚨 خطر مرتفع" : "👀 يحتاج متابعة"}
                      </p>
                      {risk.reasons.length > 0 && (
                        <ul className="m-0 list-none space-y-0.5 p-0">
                          {risk.reasons.map((reason, i) => (
                            <li key={i} className="text-xs text-ink-soft leading-relaxed">• {reason}</li>
                          ))}
                        </ul>
                      )}
                      <p className="text-xs font-bold text-ink leading-relaxed">{risk.action.message}</p>
                      {risk.action.kind === "extra_training" && weakIds.length > 0 && (
                        <div className="flex items-center gap-2 flex-wrap">
                          {weakIds.map((id) => (
                            <Link
                              key={id}
                              href={`/workspace/lesson/${id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper-2 px-2 py-0.5 mono text-[10px] text-ink-soft hover:text-ink hover:border-rule-strong transition-colors"
                            >
                              <span aria-hidden>🎯</span>
                              <span className="max-w-36 truncate">{titles[id] ?? "المحاضرة الضعيفة"}</span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 📋 تقرير الجاهزية — كل مؤشر لمصدره، والناقص «—» مش رقم مخترع */}
                {(() => {
                  const readiness = readinessPerSubject.get(s.plan.id);
                  if (!readiness) return null;
                  const LEVEL_BADGE: Record<string, string> = {
                    no_data: "bg-paper-2 text-ink-soft border-rule",
                    needs_work: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30",
                    on_track: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
                    ready: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
                  };
                  const LEVEL_LABEL: Record<string, string> = {
                    no_data: "مفيش قياسات",
                    needs_work: "محتاجة شغل",
                    on_track: "على الطريق",
                    ready: "جاهز",
                  };
                  const CONF_LABEL: Record<string, string> = { low: "ثقة قليلة", medium: "ثقة متوسطة", high: "ثقة عالية" };
                  return (
                    <div className="rounded-[var(--r-sm)] border border-rule bg-paper-2/60 p-3 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="m-0 mono text-[11px] font-bold text-ink">📋 جاهزية الامتحان</p>
                        <span className={`rounded-full border px-2 py-0.5 mono text-[10px] ${LEVEL_BADGE[readiness.level]}`}>
                          {LEVEL_LABEL[readiness.level]}
                        </span>
                        <span className="mono text-[10px] text-ink-soft">{CONF_LABEL[readiness.confidence]}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {readiness.indicators.map((ind) => (
                          <div key={ind.key} title={ind.source}>
                            <p className="m-0 mono text-[10px] text-ink-soft">{ind.label}</p>
                            <p className={`m-0 font-display font-extrabold text-lg leading-tight ltr-num ${ind.value === null ? "text-ink-soft" : "text-ink"}`}>
                              {ind.value === null ? "—" : `${toArabicNum(ind.value)}%`}
                            </p>
                          </div>
                        ))}
                      </div>
                      <p className="m-0 text-xs text-ink-soft leading-relaxed">{readiness.summary}</p>
                    </div>
                  );
                })()}

                {/* مهمة النهاردة */}
                {s.todaysTask ? (
                  <div className="bg-paper-2 border border-rule rounded-[var(--r-sm)] p-3 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="tag">{s.isLate ? "متأخر" : "النهاردة"}</span>
                      <span className="mono text-[11px]">{DAY_KIND_LABEL[s.todaysTask.kind]}</span>
                      <span className="mono text-[11px] text-ink-soft">
                        {relativeDayLabel(s.todaysTask.studyDate, today)}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-ink leading-relaxed">{s.todaysTask.title}</p>
                    {s.todaysTask.description && (
                      <p className="text-xs text-ink-soft leading-relaxed">{s.todaysTask.description}</p>
                    )}
                    <DaySourceChips day={s.todaysTask} titles={titles} />
                  </div>
                ) : (
                  <p className="text-xs text-ink-soft leading-relaxed">
                    مفيش مهمة مستحقة — كل اللي فات خلص. 👌
                  </p>
                )}

                {/* 🔥 وضع ليلة الامتحان — المواد الحرجة بس */}
                {s.risk === "critical" && (
                  <div className="rounded-[var(--r-sm)] border border-red-500/30 bg-red-500/5 p-3 space-y-2">
                    <p className="mono text-[11px] font-bold text-red-600 dark:text-red-400">
                      🔥 وضع ليلة الامتحان
                    </p>
                    <p className="text-xs text-ink-soft leading-relaxed">
                      راجع الزتونة بتاعة كل محاضرة من مساحة الدرس، وولّد امتحان سريع على أحدث ٣ محاضرات.
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      {s.plan.days
                        .flatMap((d) => d.lectureIds)
                        .slice(-3)
                        .map((id) => (
                          <Link
                            key={id}
                            href={`/workspace/lesson/${id}`}
                            className="inline-flex items-center gap-1 rounded-full border border-rule bg-paper-2 px-2 py-0.5 mono text-[10px] text-ink-soft hover:text-ink hover:border-rule-strong transition-colors"
                          >
                            <span aria-hidden>⚡</span>
                            <span className="max-w-36 truncate">{titles[id] ?? "زتونة المحاضرة"}</span>
                          </Link>
                        ))}
                      <Link
                        href="/exams?gen=1"
                        className="inline-flex items-center gap-1 rounded-full bg-red-500/10 border border-red-500/30 px-2 py-0.5 mono text-[10px] font-bold text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors"
                      >
                        <span aria-hidden>📝</span> امتحان سريع
                      </Link>
                      <Link
                        href={`/diagnostic?mode=sim`}
                        className="inline-flex items-center gap-1 rounded-full bg-red-500/10 border border-red-500/30 px-2 py-0.5 mono text-[10px] font-bold text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors"
                      >
                        <span aria-hidden>🎬</span> محاكاة بوقت حقيقي
                      </Link>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* 📊 التقرير الأسبوعي — آخر 7 أيام بأرقام صادقة ومصدرها واضح */}
      <section className="sheet-card mt-6 p-5 space-y-3" aria-label="التقرير الأسبوعي">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-display font-extrabold text-base text-ink">📊 تقرير الأسبوع</h2>
          <p className="mono text-[10px] text-ink-soft">آخر ٧ أيام · من جلسات مذاكرتك واختباراتك الفعلية</p>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-rule bg-paper-2 p-3 text-center">
            <p className="font-display font-extrabold text-xl text-ink ltr-num">{toArabicNum(weekReport.minutesStudied)}</p>
            <p className="mono mt-1 text-[10px] text-ink-soft">دقيقة مذاكرة فعلية</p>
          </div>
          <div className="rounded-xl border border-rule bg-paper-2 p-3 text-center">
            <p className="font-display font-extrabold text-xl text-ink ltr-num">{toArabicNum(weekReport.daysActive)}</p>
            <p className="mono mt-1 text-[10px] text-ink-soft">أيام فيها مذاكرة</p>
          </div>
          <div className="rounded-xl border border-rule bg-paper-2 p-3 text-center">
            <p className="font-display font-extrabold text-xl text-ink ltr-num">{toArabicNum(weekReport.quizzesTaken)}</p>
            <p className="mono mt-1 text-[10px] text-ink-soft">اختبارات دروس</p>
          </div>
          <div className="rounded-xl border border-rule bg-paper-2 p-3 text-center">
            <p className="font-display font-extrabold text-xl text-ink ltr-num">
              {weekReport.quizPassRate !== null ? `${toArabicNum(weekReport.quizPassRate)}%` : "—"}
            </p>
            <p className="mono mt-1 text-[10px] text-ink-soft">نسبة النجاح</p>
          </div>
        </div>
        <p className="text-sm text-ink leading-relaxed rounded-xl border border-rule bg-paper-2/60 p-3">
          {weekReport.verdict}
        </p>
      </section>
    </PageShell>
  );
}
