"use client";

/* ======================================================================
   🎮 كارت رحلة زنقة الفاينل — الداشبورد
   ----------------------------------------------------------------------
   نظرة واحدة على رحلة المادة الجارية: ماجيك بمزاجه الحقيقي، شريط
   الإحصائيات (XP · Streak · المستويات)، والسلم التدريجي لدروس المادة
   المفتوحة — كل درس كورة بتفتح مساحة الدرس مباشرة.

   • البيانات من /api/final-survival/journey-overview — نفس مصدر خريطة
     الكور وماجيك الوكيل (مصدر واحد للحقيقة، صفر بيانات وهمية).
   • الإتمام صادق: ✓ فقط للاختبار الناجح — الفتح لا يُحسب إنجازًا.
   • حالات التحميل والفشل والفراغ واضحة ومختلفة.
   ====================================================================== */

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatedGamePath, type GamePathNode } from "@/app/final-survival/components/AnimatedGamePath";
import { EmergencyFocusMode } from "@/app/final-survival/components/EmergencyFocusMode";

interface JourneyLevel {
  lectureId: string;
  title: string | null;
  number: number;
  status: "done" | "current" | "locked";
  stars: number;
}

interface JourneyOverview {
  planId: string;
  subject: string;
  examDate: string;
  daysLeft: number;
  levelsTotal: number;
  levelsDone: number;
  currentLevel: { number: number; title: string | null } | null;
  xp: number;
  streak: number;
  starsTotal: number;
  boss: "locked" | "unlocked" | "defeated";
  mood: { emoji: string; message: string };
  levels: JourneyLevel[];
}

const AR = (n: number) => new Intl.NumberFormat("ar-EG").format(n);

function LadderOrb({ level }: { level: JourneyLevel }) {
  const href = `/workspace/lesson/${level.lectureId}`;
  const title = level.title ?? "بلا عنوان — بيتعالج";
  const base =
    "grid size-10 shrink-0 place-items-center rounded-full border-2 text-xs font-extrabold transition hover:scale-105";
  if (level.status === "done") {
    return (
      <Link
        href={href}
        title={`مستوى ${level.number}: ${title} — مكتمل`}
        aria-label={`مستوى ${level.number}: ${title} — مكتمل`}
        className={`${base} border-emerald-500 bg-emerald-500/15 text-emerald-500 dark:text-emerald-400`}
      >
        ✓
      </Link>
    );
  }
  if (level.status === "current") {
    return (
      <Link
        href={href}
        title={`مستوى ${level.number}: ${title} — الحالي`}
        aria-label={`مستوى ${level.number}: ${title} — الحالي، ابدأ الدرس`}
        className={`${base} border-amber-400 bg-amber-400/15 text-amber-500 dark:text-amber-300 shadow-[0_0_14px_rgba(251,191,36,0.45)]`}
      >
        ▶
      </Link>
    );
  }
  return (
    <span
      title={`مستوى ${level.number}: ${title} — مقفول`}
      aria-label={`مستوى ${level.number}: ${title} — مقفول`}
      className={`${base} border-rule bg-paper-2 text-ink-soft/60`}
    >
      🔒
    </span>
  );
}

export function FinalSurvivalCard() {
  const [journeys, setJourneys] = useState<JourneyOverview[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/final-survival/journey-overview");
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { journeys?: JourneyOverview[] };
        if (!alive) return;
        setJourneys(Array.isArray(json.journeys) ? json.journeys : []);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (failed) {
    return (
      <section className="rounded-2xl border border-rule bg-paper-2 p-4 text-sm text-ink-soft" aria-live="polite">
        🎮 مش قادرين نجيب رحلة زنقة الفاينل دلوقتي —{" "}
        <Link href="/final-survival" className="font-bold text-ink underline decoration-rule underline-offset-4">
          افتح لوحة الإنقاذ
        </Link>
        .
      </section>
    );
  }

  if (journeys === null) {
    return (
      <section className="rounded-2xl border border-rule bg-paper-2 p-4 animate-pulse" aria-busy="true" aria-label="رحلة زنقة الفاينل — بتحمّل">
        <div className="h-5 w-40 rounded bg-paper-3" />
        <div className="mt-3 h-4 w-full max-w-sm rounded bg-paper-3" />
        <div className="mt-4 flex gap-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="size-10 rounded-full bg-paper-3" />
          ))}
        </div>
      </section>
    );
  }

  // مفيش رحلات نشطة → بطاقة دعوة صادقة للبداية.
  if (journeys.length === 0) {
    return (
      <section className="rounded-2xl border border-red-500/25 bg-gradient-to-l from-red-500/[0.06] to-amber-400/[0.04] p-5" aria-label="ابدأ زنقة الفاينل">
        <div className="flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-red-500 to-amber-500 text-2xl shadow-md" aria-hidden>
            🪄
          </span>
          <div className="min-w-0">
            <h2 className="font-display font-extrabold text-base text-ink">زنقة الفاينل ⚡</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
              فاضل كام يوم على الامتحانات؟ سجّل موادك وهنمشي معاك مستوى بمستوى لحد الـFinal Boss.
            </p>
          </div>
        </div>
        <Link
          href="/final-survival"
          className="mt-3 inline-block rounded-xl bg-red-600 px-5 py-2.5 text-sm font-bold text-white shadow-[0_0_16px_rgba(220,38,38,0.3)] transition hover:bg-red-500"
        >
          🎮 ابدأ الرحلة
        </Link>
      </section>
    );
  }

  // أقرب امتحان = الرحلة المفتوحة حاليًا — والباقي في لوحة الإنقاذ.
  const active = [...journeys].sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const shownLevels = active.levels.slice(0, 6);
  const restLevels = Math.max(0, active.levels.length - shownLevels.length);
  const urgency: "critical" | "pressure" | "normal" =
    active.daysLeft <= 3 ? "critical" : active.daysLeft <= 7 ? "pressure" : "normal";

  const pathNodes: GamePathNode[] = [
    ...shownLevels.map((level) => ({
      id: level.lectureId,
      label: level.title ?? `محاضرة ${level.number}`,
      sublabel:
        level.status === "done"
          ? `مكتمل · ${level.stars > 0 ? "★".repeat(level.stars) : "✓"}`
          : level.status === "current"
          ? "محطتك الحالية — افتحها وارفع المحاضرة"
          : "مقفول لحد ما تخلّص اللي قبله",
      status: level.status,
      href: level.status === "locked" ? undefined : `/workspace/lesson/${level.lectureId}`,
    })),
    {
      id: "final-boss",
      label: "👑 Final Boss",
      sublabel:
        active.boss === "unlocked"
          ? "فتح! ادخل امتحان المحاكاة النهائي"
          : active.boss === "defeated"
          ? "مبروك! هزمت البوس وجاهز للامتحان 🎉"
          : "بيفتح بعد ما تخلّص كل محطات الزنقة",
      status: "boss",
      href: active.boss === "unlocked" ? `/final-survival/journey/${active.planId}` : undefined,
    },
  ];

  return (
    <section
      className="rounded-2xl border-2 border-red-500/30 bg-gradient-to-l from-red-500/[0.06] to-amber-400/[0.04] p-5 space-y-4"
      aria-label={`رحلة زنقة الفاينل — ${active.subject}`}
    >
      {/* الترويسة: ماجيك + المادة + العد للامتحان */}
      <div className="flex items-start gap-3">
        <span
          className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-red-500 to-amber-500 text-2xl shadow-md"
          role="img"
          aria-label={`ماجيك — ${active.mood.message}`}
        >
          {active.mood.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display font-extrabold text-base text-ink">زنقة الفاينل ⚡</h2>
            <span className="rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 mono text-[10px] font-bold text-red-600 dark:text-red-400">
              {active.subject}
            </span>
            <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 mono text-[10px] font-bold text-amber-600 dark:text-amber-300">
              مسار إنقاذ منفصل عن خطتك العادية
            </span>
          </div>
          <p className="mt-1 text-xs font-bold leading-relaxed text-ink">
            🚨 رسالة الفاينل: {active.mood.message} — ركّز في محطة واحدة بس دلوقتي!
          </p>
        </div>
        <div className="shrink-0 text-center">
          <p className={`font-display font-extrabold text-2xl leading-none ltr-num ${active.daysLeft <= 2 ? "text-red-500" : "text-ink"}`}>
            {active.daysLeft <= 0 ? "!" : AR(active.daysLeft)}
          </p>
          <p className="mono mt-1 text-[10px] text-ink-soft">
            {active.daysLeft <= 0 ? "الامتحان النهاردة" : active.daysLeft === 1 ? "يوم للامتحان" : "أيام للامتحان"}
          </p>
        </div>
      </div>

      {/* شريط الإحصائيات — أرقام حقيقية من الرحلة */}
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
        <span className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-amber-600 dark:text-amber-300 ltr-num">
          ⚡ {AR(active.xp)} XP
        </span>
        <span className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-red-600 dark:text-red-400 ltr-num">
          🔥 {AR(active.streak)} يوم
        </span>
        <span className="rounded-lg border border-rule bg-paper px-2.5 py-1 text-ink ltr-num">
          ⭐ {AR(active.starsTotal)}
        </span>
        <span className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-600 dark:text-emerald-400 ltr-num">
          🏅 {AR(active.levelsDone)}/{AR(active.levelsTotal)}
        </span>
      </div>

      {/* 🗺️ خريطة المسار المتحركة ظاهرة مباشرة في الداشبورد */}
      <div className="rounded-2xl border border-rule/70 bg-paper/60 p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="mono text-[10px] font-bold text-ink-soft">
            خريطة محطات الزنقة — {active.currentLevel ? `المحطة ${AR(active.currentLevel.number)} هي خطوتك الجاية` : "كل المحطات خلصت — البوس مستنيك 👑"}
          </p>
          {restLevels > 0 && (
            <Link
              href={`/final-survival/journey/${active.planId}`}
              className="mono shrink-0 text-[10px] font-bold text-amber-500 hover:underline"
            >
              +{AR(restLevels)} محطات في الخريطة الكاملة
            </Link>
          )}
        </div>
        <AnimatedGamePath nodes={pathNodes} urgency={urgency} />
      </div>

      {/* CTA — زرار الطوارئ + الدخول للخريطة */}
      <div className="flex flex-wrap items-center gap-2">
        <EmergencyFocusMode
          currentTaskTitle={active.currentLevel?.title ?? undefined}
          currentTaskHref={
            active.levels.find((l) => l.status === "current")
              ? `/workspace/lesson/${active.levels.find((l) => l.status === "current")!.lectureId}`
              : `/final-survival/journey/${active.planId}`
          }
        />
        <Link
          href={`/final-survival/journey/${active.planId}`}
          className="ms-auto inline-block rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-[0_0_14px_rgba(220,38,38,0.3)] transition hover:bg-red-500"
        >
          {active.boss === "unlocked" ? "👑 الـFinal Boss فتح — يلا نكسّره" : "كمّل الرحلة 🎮"}
        </Link>
      </div>
    </section>
  );
}
