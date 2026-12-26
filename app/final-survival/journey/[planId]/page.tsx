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
import {
  blueprintLine,
  bossMagicLine,
  journeyBadges,
  magicDecisionMeta,
  parseBlueprint,
  type BossState,
  type JourneyBlueprint,
} from "@/lib/journey-game";
import { BossBlueprintForm } from "@/components/final-survival/BossBlueprintForm";
import { readJourneyGameState } from "@/lib/journey-game-server";
import { magicMood } from "@/lib/magic/mood";
import { STUDY_DAY_XP_REWARD } from "@/lib/shop/economy";
import { weekWindowStart } from "@/lib/weekly-report";

export const metadata: Metadata = {
  title: "خريطة الرحلة — زنقة الفاينل ⚡",
  description: "رحلتك كمستويات لعبة: كل محاضرة مستوى، وآخرها Final Boss.",
};

/* ═══════════════════════════ ستايل اللعبة ═══════════════════════════ */

/** كور Duolingo: كل مستوى كورة دارية جواها عنوان الدرس. */
const ORB_ROW = 190; // ارتفاع صف المستوى — المسار متبني عليه
/** مواقع الكور على المسار المتعرج (٪ من العرض): وسط ← يمين ← شمال. */
const ORB_X = [50, 22, 78];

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

  /* ── Blueprint الفاينل — وصف الطالب لشكل امتحانه (من journey jsonb) ── */
  const { data: journeyRow } = await supabase
    .from("exam_plans")
    .select("journey")
    .eq("id", plan.id)
    .single();
  const blueprint = parseBlueprint(
    (typeof journeyRow?.journey === "object" && journeyRow?.journey !== null
      ? (journeyRow.journey as Record<string, unknown>).exam_blueprint
      : null)
  );

  /* ── حالة اللعبة — مصدر واحد مشترك مع ماجيك الوكيل (lib/journey-game-server) ── */
  const game = await readJourneyGameState(supabase, user.id, plan, today);
  const levels = game.levels;
  const doneCount = game.levelsDone;
  const totalLevels = game.levelsTotal;
  const progressPct = totalLevels > 0 ? Math.round((doneCount / totalLevels) * 100) : 0;
  const xp = game.xp;
  const streak = game.streak;
  const hasDiagnostic = game.hasDiagnostic;
  const boss = game.boss;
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
    completedToday: game.completedToday ? 1 : 0,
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

      {/* ── حلقة الفشل: القاعدة الواضحة — تظهر لما يكون فيه مستوى محتاج مراجعة ── */}
      {levels.some((l) => l.needsReview) && (
        <section className="rounded-2xl border border-red-500/25 bg-red-500/[0.04] p-4" aria-label="قاعدة إعادة المحاولة">
          <p className="mono text-[11px] font-bold text-red-600 dark:text-red-400">🩹 مستوى محتاج مراجعة</p>
          <p className="mt-1 text-sm text-ink leading-relaxed">
            رسبت في اختبار المستوى؟ <b>مفيش عقاب ولا حاجة بتضيع</b> — المستوى مفتوح والمحاولات مجانية.
            افتح الدرس ← معمل التدريب ← <b>نقاط الضعف</b>: هتلاقي تدريب مركّز على اللي غلطت فيه بالظبط.
            نجاح ≥ <span className="ltr-num tnum">60%</span> في محاولة تانية يفتح المستوى اللي بعده.
          </p>
        </section>
      )}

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
              {hasDiagnostic && game.diagnostic?.overallPct !== null && game.diagnostic ? (
                <p className="text-xs text-ink-soft">
                  نتيجتك <span className="ltr-num tnum font-bold text-ink">{toArabicNum(game.diagnostic.overallPct ?? 0)}%</span>
                  {" · "}محاضرات محتاجة تركيز{" "}
                  <span className="ltr-num tnum font-bold text-ink">{toArabicNum(game.diagnostic.weakCount)}</span>
                  {" · "}الشرح والتدريب مبنيين عليها.
                </p>
              ) : hasDiagnostic ? (
                <p className="text-xs text-ink-soft">خلصت — نقاط ضعفك مسجلة والتدريب مبني عليها.</p>
              ) : (
                <p className="text-xs text-ink-soft">امتحان قصير يحدد مستواك — بيوجّه كل اللي جاي.</p>
              )}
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
              {/* المسار الكامل — متقطع باهت: اللي فاضل */}
              <polyline
                points={levels
                  .map((_, i) => `${ORB_X[i % ORB_X.length]},${i * ORB_ROW + ORB_ROW / 2}`)
                  .join(" ")}
                fill="none"
                stroke="currentColor"
                className="text-rule"
                strokeWidth={3}
                strokeDasharray="1 11"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              {/* شريط التقدم — بيتملي بالذهبي مع كل مستوى بتخلصه */}
              {(() => {
                // امتداد الشريط لحد الكورة اللي واقف عليها (المستوى الحالي)
                const filled = Math.min(
                  doneCount + (levels.some((l) => l.status === "current") ? 1 : 0),
                  levels.length
                );
                if (filled < 2) return null;
                return (
                  <polyline
                    points={levels
                      .slice(0, filled)
                      .map((_, i) => `${ORB_X[i % ORB_X.length]},${i * ORB_ROW + ORB_ROW / 2}`)
                      .join(" ")}
                    fill="none"
                    stroke="currentColor"
                    className="text-amber-400"
                    strokeWidth={4}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })()}
            </svg>

            {levels.map((level, i) => {
              const style = ORB_STYLE[level.status];
              // مستوى من مصدر (محاضرة/ملف) → بوابة مساحة العمل.
              // مستوى من يوم الخطة (lectureId === dayId) → درس الخطة نفسه،
              // وشروحه بالذكاء الاصطناعي من موضوع اليوم.
              const href =
                level.dayId && level.lectureId === level.dayId
                  ? `/lesson/${level.dayId}`
                  : `/workspace/lesson/${level.lectureId}`;
              const title = level.title ?? "بلا عنوان — الملف لسه بيتعالج";
              const orbInner = (
                <>
                  {level.status === "done" && <span className="block text-2xl leading-none" aria-hidden>✓</span>}
                  {level.status === "locked" && <span className="block text-2xl leading-none" aria-hidden>🔒</span>}
                  <span className="mt-1 line-clamp-2 text-[13px] font-extrabold leading-tight">{title}</span>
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
                    {/* فقاعة البدء فوق المستوى الحالي — بتتغير لما تكون محاولة متأخرة */}
                    {level.status === "current" && (
                      <span
                        className="animate-bounce absolute -top-2 z-10 whitespace-nowrap rounded-xl border border-amber-400/60 bg-paper px-3 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300 shadow-md"
                        dir="rtl"
                      >
                        {level.needsReview ? (
                          <>كمّل محاولتك 🩹</>
                        ) : (
                          <>ابدأ التحدي ⚡ +<span className="ltr-num tnum">{toArabicNum(STUDY_DAY_XP_REWARD)}</span> XP</>
                        )}
                      </span>
                    )}

                    {/* الكورة — عنوان الدرس جواها */}
                    {level.status === "locked" ? (
                      <div
                        role="img"
                        aria-label={`مستوى ${level.number}: ${title} — مقفول`}
                        title={title}
                        className={`relative grid size-36 place-items-center rounded-full border-4 p-3 text-center ${style.ring} ${style.text}`}
                      >
                        <span className="absolute -right-1 -top-1 grid size-7 place-items-center rounded-full text-[11px] font-extrabold ltr-num" aria-hidden>
                          {toArabicNum(level.number)}
                        </span>
                        {orbInner}
                      </div>
                    ) : (
                      <Link
                        href={href}
                        aria-label={`مستوى ${level.number}: ${title}${level.status === "done" ? " — مكتمل" : " — الحالي"}`}
                        title={title}
                        className={`group relative grid size-36 place-items-center rounded-full border-4 p-3 text-center transition hover:scale-105 ${style.ring} ${style.text} ${"glow" in style && style.glow ? style.glow : ""}`}
                      >
                        <span className={`absolute -right-1 -top-1 grid size-7 place-items-center rounded-full text-[11px] font-extrabold ltr-num ${style.chip}`} aria-hidden>
                          {toArabicNum(level.number)}
                        </span>
                        {orbInner}
                        {/* هافر: ابدأ الدرس — طبقة فوق الكورة */}
                        <span
                          className="absolute inset-0 z-10 grid place-items-center rounded-full bg-black/65 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                          aria-hidden
                        >
                          <span className="px-2 text-center text-[13px] font-extrabold text-white">
                            {level.needsReview ? "كمّل محاولتك 🩹" : level.status === "done" ? "راجع الدرس ↺" : "ابدأ الدرس ⚡"}
                          </span>
                        </span>
                      </Link>
                    )}

                    {/* حلقة الفشل: الكورة الحالية اللي فشل فيها بتقول الصدق بوضوح */}
                    {level.status === "current" && level.needsReview && (
                      <span className="rounded-full border border-red-500/40 bg-red-500/10 px-2.5 py-0.5 mono text-[10px] font-bold text-red-600 dark:text-red-400">
                        محتاج مراجعة 🩹{typeof level.lastFailedPct === "number" && (
                          <> · آخر محاولة <span className="ltr-num tnum">{toArabicNum(level.lastFailedPct)}%</span></>
                        )}
                      </span>
                    )}

                    {/* قرار ماجيك من حلقة التشخيص — لكل مستوى عليه قياس */}
                    {(() => {
                      const diag = game.diagnostic?.byLecture[level.lectureId] ?? null;
                      if (!diag) return null;
                      const meta = magicDecisionMeta(diag.decision);
                      return (
                        <span className={`mono text-[10px] font-bold ${meta.cls}`}>
                          {meta.emoji} {meta.label} · <span className="ltr-num tnum">{toArabicNum(diag.pct)}%</span>
                        </span>
                      );
                    })()}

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
        <BossCard
          state={boss}
          doneCount={doneCount}
          totalLevels={totalLevels}
          subject={plan.subject}
          planId={plan.id}
          blueprint={blueprint}
          diagnosticPct={game.diagnostic?.overallPct ?? null}
          weakCount={game.diagnostic?.weakCount ?? 0}
          hasDiagnostic={game.diagnostic !== null}
        />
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
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2" aria-label="رحلة محتاجة محاضرات مادتها">
          <p className="mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
            📚 الرحلة دي محتاجة محاضرات مادتها
          </p>
          <p className="text-sm text-ink leading-relaxed">
            مفيش مستويات هنا عشان الخطة دي اتعملت من غير ما تربط ليها محاضرات أو ملفات —
            <b> ومش بنولّد مستويات تلقائي من المكتبة</b>.
            اعتمد خطة جديدة وارفع محاضراتك (صوت أو PDF) من خطوة المصادر — اللي تختاره هو اللي
            يبقى مستويات على الخريطة دي.
          </p>
          <Link href="/exams/prep" className="inline-block rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-500 transition-colors">
            اعتمد خطة جديدة واختار محاضراتك
          </Link>
        </section>
      )}
    </PageShell>
  );
}

/* ═══════════════════════════ FINAL BOSS ═══════════════════════════ */

function BossCard({
  state,
  doneCount,
  totalLevels,
  subject,
  planId,
  blueprint,
  diagnosticPct,
  weakCount,
  hasDiagnostic,
}: {
  state: BossState;
  doneCount: number;
  totalLevels: number;
  subject: string;
  planId: string;
  /** وصف الطالب لشكل الفاينل الحقيقي — null = لسه معلنهوش. */
  blueprint: JourneyBlueprint | null;
  /** نسبة آخر تشخيص للمادة — null لو مفيش. */
  diagnosticPct: number | null;
  /** عدد المحاضرات اللي التشخيص قال إنها أولوية عالية. */
  weakCount: number;
  hasDiagnostic: boolean;
}) {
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

        {/* تقرير جاهزية مصغّر — كل الأرقام من مصادر حقيقية */}
        <div className="flex flex-wrap justify-center gap-2 text-xs font-bold" aria-label="تقرير الجاهزية">
          <span className="rounded-xl border border-rule bg-paper px-3 py-1.5 text-ink">
            🗺️ التغطية <span className="ltr-num tnum">{toArabicNum(doneCount)}/{toArabicNum(totalLevels)}</span>
          </span>
          {diagnosticPct !== null && (
            <span className="rounded-xl border border-rule bg-paper px-3 py-1.5 text-ink">
              🎯 التشخيص <span className="ltr-num tnum">{toArabicNum(diagnosticPct)}%</span>
            </span>
          )}
          {hasDiagnostic && weakCount > 0 && (
            <span className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-red-600 dark:text-red-400">
              🔴 محتاجة تركيز <span className="ltr-num tnum">{toArabicNum(weakCount)}</span>
            </span>
          )}
        </div>
        {state !== "locked" && !hasDiagnostic && (
          <p className="mono text-[10px] text-ink-soft">
            اعمل تشخيص للمادة الأول — البوس بيجيب أسئلة على نقاط ضعفك كمان.
          </p>
        )}

        {state === "locked" && (
          <p className="mono text-[11px] text-ink-soft">
            <span className="ltr-num tnum">{toArabicNum(doneCount)}/{toArabicNum(totalLevels)}</span> مستويات — كمّل الباقي عشان يفتح.
          </p>
        )}
        {/* 🧩 Blueprint: شكل الفاينل الحقيقي — معلن ⇒ شارات + محاكاة بالعدد المعلن، ناقص ⇒ نموذج قصير */}
        {blueprint ? (
          <>
            <p className="mono text-[11px] font-bold text-ink-soft" aria-label="شكل الفاينل">
              🧩 الفاينل بتاعك: <span className="text-ink">{blueprintLine(blueprint)}</span>
            </p>
            {state === "unlocked" && blueprint.essay + blueprint.problems > 0 && (
              <p className="mono text-[10px] text-ink-soft">
                المحاكاة دي بتغطي الـ{toArabicNum(blueprint.mcq)} MCQ — المقالي والمسائل ({toArabicNum(blueprint.essay + blueprint.problems)}) بتتدرب في معمل التدريب جوه الدرس.
              </p>
            )}
          </>
        ) : state !== "locked" ? (
          <BossBlueprintForm planId={planId} />
        ) : (
          <p className="mono text-[10px] text-ink-soft">
            قبل ما تفتح: هنوصف الفاينل بتاعك (MCQ · مقالي · مسائل) عشان المحاكاة تبني نفس الشكل.
          </p>
        )}

        {state === "unlocked" && (
          <Link
            href={`/diagnostic?mode=sim&subject=${encodeURIComponent(subject)}${blueprint ? `&count=${blueprint.mcq}` : ""}`}
            className="inline-block rounded-xl bg-red-600 px-6 py-3 text-sm font-extrabold text-white shadow-[0_0_20px_rgba(220,38,38,0.45)] hover:bg-red-500 transition-colors"
          >
            {blueprint
              ? `⚡ ابدأ محاكاة ${toArabicNum(blueprint.mcq)} MCQ`
              : "⚡ ابدأ الامتحان النهائي"}
          </Link>
        )}
        {state === "defeated" && (
          <Link
            href={`/diagnostic?mode=sim&subject=${encodeURIComponent(subject)}`}
            className="inline-block rounded-xl border border-amber-400/60 px-6 py-3 text-sm font-extrabold text-amber-600 dark:text-amber-300 hover:bg-amber-400/10 transition-colors"
          >
            🏆 شوف تقرير الجاهزية
          </Link>
        )}
        <p className="text-xs text-ink-soft">
          عايز امتحانات الدكتور السابقة نفسها؟{" "}
          <Link
            href={`/exams?tab=bank&subject=${encodeURIComponent(subject)}`}
            className="font-bold text-ink underline underline-offset-4 hover:text-amber-600 dark:hover:text-amber-300"
          >
            بنك الامتحانات — {subject} 📚
          </Link>
        </p>
      </div>
    </li>
  );
}
