/* ======================================================================
   🗺️ خريطة الرحلة — /final-survival/journey/[planId]
   ----------------------------------------------------------------------
   رحلة مادة واحدة كمستويات لعبة: التشخيص ← المحاضرات (كل محاضرة مستوى)
   ← المراجعة والتدريب ← المحاكاة النهائية. كل محاضرة بتفتح مساحة الدرس
   مباشرة، والحالة صادقة من الإتمام الحقيقي (نجاح ≥60% في اختبار الدرس) —
   فتح الصفحة لا يُحسب إنجازًا.

   Server Component بالكامل — صفر JS كلاينت. منطق المراحل في lib/journey.ts
   (pure ومُختبَر). مفيش بيانات وهمية: عنوان ناقص = «محاضرة بلا عنوان»
   وواضح إن الملف لسه بيتعالج.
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
import { normalizeSubjectKey } from "@/lib/final-survival";
import { buildJourneyPhases, buildLibraryLectureNodes, type JourneyNodeStatus } from "@/lib/journey";
import { magicMood } from "@/lib/magic/mood";
import { weekWindowStart } from "@/lib/weekly-report";

export const metadata: Metadata = {
  title: "خريطة الرحلة — زنقة الفاينل ⚡",
  description: "رحلتك في المادة كمستويات: من التشخيص لحد الامتحان النهائي.",
};

/** عناوين مصادر خطة واحدة — استعلامان فقط (lectures + materials). */
async function fetchPlanTitles(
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

const NODE_STYLE: Record<JourneyNodeStatus, { circle: string; label: string; labelCls: string }> = {
  done: {
    circle: "bg-emerald-600 text-white border-emerald-600",
    label: "مكتملة",
    labelCls: "text-emerald-600 dark:text-emerald-400",
  },
  current: {
    circle: "bg-marker text-[var(--on-accent)] border-marker shadow-[0_0_0_6px_color-mix(in_srgb,var(--marker,#10b981)_18%,transparent)]",
    label: "النهاردة",
    labelCls: "text-ink font-extrabold",
  },
  pending: {
    circle: "bg-paper-2 text-ink-soft border-rule",
    label: "لم تبدأ",
    labelCls: "text-ink-soft",
  },
};

const PHASE_STATUS_BADGE: Record<string, { text: string; cls: string }> = {
  done: { text: "✓ اكتملت", cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
  current: { text: "جارية", cls: "border-marker/40 bg-marker/10 text-ink" },
  pending: { text: "في الانتظار", cls: "border-rule bg-paper-2 text-ink-soft" },
};

export default async function JourneyPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/final-survival/journey/${planId}`);

  // الخطة ملك هذا الطالب فقط — الاستعلام نفسه هو حماية الملكية (RLS زيادة).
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
            className="inline-block rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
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

  // عناوين المحاضرات من السجلات الفعلية — مش من الخطة.
  const titles = await fetchPlanTitles(
    supabase,
    plan.days.flatMap((d) => [...d.lectureIds, ...d.documentIds])
  );

  // في تشخيص مكتمل للمادة دي؟ (أي جلسة تشخيص AI مكتملة — أحدث واحدة كفاية)
  const { data: diagRow } = await supabase
    .from("ai_diagnostic_sessions")
    .select("id")
    .eq("user_id", user.id)
    .eq("status", "completed")
    .eq("mode", "diagnostic")
    .ilike("subject_name", plan.subject)
    .limit(1);
  // مطابقة بالاسم مش مضمونة (صياغات مختلفة) — نجرب مطابقة المفتاح الطبيعي كمان.
  let hasDiagnostic = (diagRow?.length ?? 0) > 0;
  if (!hasDiagnostic) {
    const { data: allDiag } = await supabase
      .from("ai_diagnostic_sessions")
      .select("subject_name")
      .eq("user_id", user.id)
      .eq("status", "completed")
      .eq("mode", "diagnostic")
      .limit(200);
    hasDiagnostic = (allDiag ?? []).some(
      (r: { subject_name: string | null }) => normalizeSubjectKey(r.subject_name ?? "") === normalizeSubjectKey(plan.subject)
    );
  }

  const phases = buildJourneyPhases({ plan, today, titles, hasDiagnostic });

  // 🧠 Journey v2 — خطة من غير محاضرات مربوطة ⇒ المستويات من مكتبة الطالب
  //    نفسها (lectures بعناوينها المتستخرجة تلقائيًا)، والإتمام من اختبارات
  //    الدروس الناجحة على أيام مساحة العمل. مفيش إتمام وهمي: اللي مافتحهاش
  //    يظهر «لم تبدأ».
  const planLectures = phases.flatMap((p) => p.lectures);
  let libraryNodes: ReturnType<typeof buildLibraryLectureNodes> = [];
  if (planLectures.length === 0) {
    const { data: libRows } = await supabase
      .from("lectures")
      .select("id, title, status, workspace_day_id")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .limit(60);
    const lib = ((libRows ?? []) as Array<{
      id: string;
      title: string | null;
      status: string;
      workspace_day_id: string | null;
    }>).map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      workspaceDayId: r.workspace_day_id,
    }));
    const dayIds = lib.map((l) => l.workspaceDayId).filter((id): id is string => id !== null);
    const { data: passedRows } = dayIds.length
      ? await supabase
          .from("lesson_quiz_attempts")
          .select("day_id")
          .eq("user_id", user.id)
          .eq("status", "passed")
          .in("day_id", dayIds)
          .limit(200)
      : { data: [] };
    const passedDays = new Set(
      ((passedRows ?? []) as Array<{ day_id: string }>).map((r) => r.day_id)
    );
    libraryNodes = buildLibraryLectureNodes(lib, passedDays);
    if (libraryNodes.length > 0) {
      const libDone = libraryNodes.filter((n) => n.status === "done").length;
      phases.splice(1, 0, {
        key: "lectures",
        title: "محاضراتك",
        description: "كل محاضراتك من مكتبتك كمستويات — افتح، افهم، واختبر نفسك.",
        status:
          libDone === libraryNodes.length
            ? "done"
            : libraryNodes.some((n) => n.status === "current")
              ? "current"
              : "pending",
        lectures: libraryNodes,
        days: [],
      });
    }
  }
  const allLectures = phases.flatMap((p) => p.lectures);
  const doneLectures = allLectures.filter((n) => n.status === "done").length;
  const journeyProgress =
    allLectures.length > 0 ? Math.round((doneLectures / allLectures.length) * 100) : 0;

  // 🎭 مزاج ماجيك على الخريطة — بيفحص تأخر المراحل وخلّص النهاردة.
  const { data: todayDoneRow } = await supabase
    .from("exam_plan_days")
    .select("id")
    .eq("user_id", user.id)
    .in(
      "id",
      plan.days.map((d) => d.id)
    )
    .eq("is_done", true)
    .gte("study_date", today)
    .limit(1);
  const { data: minutesRow } = await supabase
    .from("study_day_sessions")
    .select("active_seconds")
    .eq("user_id", user.id)
    .gte("started_at", weekWindowStart())
    .limit(200);
  const overdue = allLectures.reduce(
    (max, n) =>
      n.status !== "done" && n.studyDate && n.studyDate < today
        ? Math.max(max, Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${n.studyDate}T00:00:00Z`).getTime()) / 86400000))
        : max,
    0
  );
  const weekMinutes =
    ((minutesRow ?? []) as Array<{ active_seconds: number | null }>).reduce(
      (sum, r) => sum + (r.active_seconds ?? 0),
      0
    ) / 60;
  const journeyMood = magicMood({
    daysLeft,
    completedToday: (todayDoneRow?.length ?? 0) > 0 ? 1 : 0,
    overdueDays: overdue,
    minutesThisWeek: weekMinutes,
    progressPct: journeyProgress,
  });

  return (
    <PageShell
      eyebrow={`زنقة الفاينل ⚡ · ${relativeDayLabel(plan.examDate, today)}`}
      title={plan.subject}
      lede={`فاضل ${toArabicNum(daysLeft)} يوم على الامتحان · ${toArabicNum(doneLectures)} من ${toArabicNum(allLectures.length)} محاضرات مكتملة`}
      action={
        <>
          <Link
            href={`/final-survival/flashcards/${plan.id}`}
            className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-emerald-500/50"
          >
            🃏 البطاقات
          </Link>
          <Link
            href="/final-survival"
            className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-emerald-500/50"
          >
            ← لوحة الإنقاذ
          </Link>
        </>
      }
    >
      {/* إنجاز الرحلة — رقم صادق من المحاضرات المكتملة فعليًا */}
      <section className="sheet-card p-5 space-y-3" aria-label="إنجاز الرحلة">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display font-extrabold text-base text-ink">إنجاز الرحلة</h2>
          <p className="font-display font-extrabold text-2xl ltr-num" style={{ color: "var(--marker, #10b981)" }}>
            {toArabicNum(journeyProgress)}%
          </p>
        </div>
        <div className="meter" role="progressbar" aria-valuenow={journeyProgress} aria-valuemin={0} aria-valuemax={100} aria-label={`إنجاز رحلة ${plan.subject}`}>
          <div className="meter-fill bg-ink" style={{ width: `${journeyProgress}%` }} />
        </div>
      </section>

      {/* 🎭 مزاج ماجيك — بيتذاكر معاك على الخريطة */}
      <section className="sheet-card p-4 flex items-start gap-3" aria-label={`مزاج ماجيك — ${journeyMood.kind}`}>
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-xl" aria-hidden>
          {journeyMood.emoji}
        </span>
        <div className="min-w-0">
          <p className="mono text-[10px] font-bold text-ink-soft">ماجيك 🪄</p>
          <p className="text-sm leading-relaxed text-ink">{journeyMood.message}</p>
        </div>
      </section>

      {/* 🌙 وضع ليلة الامتحان */}
      {isExamEve && (
        <section className="rounded-2xl border border-red-500/30 bg-red-500/5 p-4" aria-label="وضع ليلة الامتحان">
          <p className="mono text-[11px] font-bold text-red-600 dark:text-red-400">🌙 وضع ليلة الامتحان</p>
          <p className="mt-1 text-sm text-ink leading-relaxed">
            الامتحان قريب جدًا — راجع زتونة كل محاضرة، وامتحان المحاكاة النهائي هو أولويتك.
          </p>
        </section>
      )}

      {/* 🔗 خطة من غير محاضرات مربوطة ومكتبة فاضية — نبّه الطالب بصدق */}
      {allLectures.length === 0 && plan.days.some((d) => d.kind === "content") && (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2" aria-label="خطة من غير محاضرات مربوطة">
          <p className="mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
            🔗 الخطة دي متعملة من غير محاضرات مربوطة
          </p>
          <p className="text-sm text-ink leading-relaxed">
            تقدر تفتح أي يوم كدرس من الخريطة عادي — بس لو عايز الشرح والزتونة والاختبار يتولدوا من محاضراتك الفعلية وتربطها بالتقدم، اعتمد خطة جديدة وهتتربط بمحاضراتك تلقائيًا.
          </p>
          <Link
            href="/exams/prep"
            className="inline-block rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
          >
            اعتمد خطة جديدة بمحاضراتك
          </Link>
        </section>
      )}

      {/* 🪜 أيام الخطة — المستويات */}
      <ol className="m-0 list-none space-y-0 p-0">
        {phases.map((phase, phaseIdx) => {
          const badge = PHASE_STATUS_BADGE[phase.status];
          const flatIdx = phaseIdx;
          return (
            <li key={phase.key}>
              {/* رأس المرحلة */}
              <div className="flex items-center gap-3 pt-6 pb-3">
                <span
                  className={`grid size-9 shrink-0 place-items-center rounded-full border font-display font-extrabold text-sm ${phase.status === "done" ? "border-emerald-600 bg-emerald-600 text-white" : phase.status === "current" ? "border-marker bg-marker text-[var(--on-accent)]" : "border-rule bg-paper-2 text-ink-soft"}`}
                  aria-hidden
                >
                  {phase.status === "done" ? "✓" : toArabicNum(flatIdx + 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display font-extrabold text-base text-ink">{phase.title}</h2>
                    <span className={`rounded-full border px-2 py-0.5 mono text-[10px] ${badge.cls}`}>{badge.text}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-soft leading-relaxed">{phase.description}</p>
                </div>
              </div>

              {/* دروس المرحلة — كل محاضرة مستوى على الخريطة */}
              {phase.lectures.length > 0 && (
                <ol className="relative mr-[17px] m-0 list-none space-y-0 border-r-2 border-rule p-0 pr-6">
                  {phase.lectures.map((node) => {
                    const style = NODE_STYLE[node.status];
                    const late = node.status !== "done" && node.studyDate !== null && node.studyDate < today;
                    const href = `/workspace/lesson/${node.lectureId}`;
                    return (
                      <li key={node.lectureId} className="relative pb-4">
                        {/* دائرة المستوى على الخط */}
                        <span
                          className={`absolute -right-[31px] top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full border text-[11px] font-bold ${style.circle}`}
                          aria-hidden
                        >
                          {node.status === "done" ? "✓" : node.status === "current" ? "▶" : ""}
                        </span>
                        <Link
                          href={href}
                          className={`block rounded-xl border p-3 transition ${node.status === "current" ? "border-marker/50 bg-marker/5 hover:bg-marker/10" : "border-rule bg-paper-2 hover:border-rule-strong"}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="min-w-0 truncate font-bold text-sm text-ink">
                              {node.title ?? "محاضرة بلا عنوان — الملف لسه بيتعالج"}
                            </p>
                            <span className={`shrink-0 mono text-[10px] ${style.labelCls}`}>
                              {node.status === "current" ? "افتح الدرس ←" : style.label}
                            </span>
                          </div>
                          {node.studyDate !== null && node.status !== "done" && (
                            <p className={`mt-1 mono text-[11px] ${late ? "text-red-600 dark:text-red-400" : "text-ink-soft"}`}>
                              {relativeDayLabel(node.studyDate, today)}
                              {late ? " · متأخرة" : ""}
                            </p>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              )}

              {/* أيام المراجعة/الاختبار — كل يوم لينك: الدرس يفتح مساحة الدرس
                  بتاع يومه (شغال حتى لو الخطة متعملة من غير محاضرات مربوطة)،
                  ويوم الاختبار يفتح المحاكاة النهائية. */}
              {phase.days.length > 0 && (
                <ol className="relative mr-[17px] m-0 list-none space-y-0 border-r-2 border-rule p-0 pr-6">
                  {phase.days.map((day) => {
                    const style = NODE_STYLE[day.status];
                    const late = day.status !== "done" && day.studyDate < today;
                    const href = day.kind === "quiz" ? "/diagnostic?mode=sim" : `/lesson/${day.dayId}`;
                    const cta = day.status === "done" ? style.label : day.kind === "quiz" ? "ابدأ المحاكاة ←" : "افتح الدرس ←";
                    return (
                      <li key={day.dayId} className="relative pb-4">
                        <span
                          className={`absolute -right-[31px] top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full border text-[11px] font-bold ${style.circle}`}
                          aria-hidden
                        >
                          {day.status === "done" ? "✓" : day.status === "current" ? "▶" : ""}
                        </span>
                        <Link
                          href={href}
                          className={`block rounded-xl border p-3 transition ${day.status === "current" ? "border-marker/50 bg-marker/5 hover:bg-marker/10" : "border-rule bg-paper-2 hover:border-rule-strong"}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="min-w-0 truncate font-bold text-sm text-ink">{day.title}</p>
                            <span className={`shrink-0 mono text-[10px] ${style.labelCls}`}>{cta}</span>
                          </div>
                          <p className={`mt-1 mono text-[11px] ${late ? "text-red-600 dark:text-red-400" : "text-ink-soft"}`}>
                            {relativeDayLabel(day.studyDate, today)}
                            {late ? " · متأخر" : ""}
                          </p>
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              )}
            </li>
          );
        })}
      </ol>

      {/* تذييل: الزتونة النهائية — ليلة الامتحان */}
      <div className="mt-8 rounded-2xl border border-rule bg-paper-2 p-5 text-center space-y-2">
        <p className="text-2xl" aria-hidden>🏁</p>
        <h2 className="font-display font-extrabold text-base text-ink">بعد آخر مستوى</h2>
        <p className="text-sm text-ink-soft leading-relaxed">
          راجع زتونة كل محاضرة، افتح وضع ليلة الامتحان من لوحة الإنقاذ، وادخل اللجنة وأنت عارف مستواك الحقيقي.
        </p>
        <Link
          href="/diagnostic?mode=sim"
          className="inline-block rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
        >
          🎬 محاكاة الامتحان النهائي
        </Link>
      </div>
    </PageShell>
  );
}
