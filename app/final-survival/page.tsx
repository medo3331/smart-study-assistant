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
  type SurvivalSubject,
} from "@/lib/final-survival";
import { DaySourceChips } from "@/components/exams/DaySourceChips";
import { DAY_KIND_LABEL } from "@/lib/exam-intent";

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

  // تقرير الجاهزية — قياسات التشخيص المكتملة (أحدث أولاً) جنب تقدم الخطة.
  const { data: diagRows } = await supabase
    .from("ai_diagnostic_sessions")
    .select("subject_name, score_percentage")
    .eq("user_id", user.id)
    .eq("status", "completed")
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
    </PageShell>
  );
}
