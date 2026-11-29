"use client";

import { useCallback } from "react";
import Link from "next/link";
import {
  NextPrayerCard,
} from "@/components/worship/NextPrayerCard";
import { TodaysWorshipCards } from "@/components/worship/TodaysWorshipCards";
import { QuranWirdCard } from "@/components/worship/QuranWirdCard";
import { DailyProgress } from "@/components/worship/DailyProgress";
import { PrayerTimesList } from "@/components/worship/PrayerTimesList";
import { TasbihCounter } from "@/components/worship/TasbihCounter";
import { QiblaCard } from "@/components/worship/QiblaCard";
import {
  WorshipChrome,
  useSharedWorshipData,
  useWorshipReward,
} from "@/components/worship/WorshipChrome";
import { Reveal } from "@/components/ui/Reveal";
import { useTodayPrayerTimes } from "@/hooks/usePrayerTimes";
import { generateDailyProgressItems } from "@/lib/islamic/utils";
import type { DailyProgressItem } from "@/lib/islamic/types";
import { todayUtc } from "@/lib/worship-data";
import {
  WORSHIP_REWARD_LABELS,
} from "@/lib/worship-rewards";

/**
 * Main Worship Dashboard Page — /worship
 *
 * كل الأرقام حقيقية:
 * • المستخدم من جلسة Supabase (WorshipChrome).
 * • المواقيت من AlAdhan بإعدادات المستخدم المحفوظة.
 * • التقدّم من worship-progress المحلي مدموج مع worship_progress في الداتابيز.
 * • الكوينز والسلسلة من الداتابيز، والمكافأة بتظهر بعد تأكيد السيرفر فقط.
 */
export default function WorshipPage() {
  return (
    <WorshipChrome>
      <WorshipHome />
    </WorshipChrome>
  );
}

function WorshipHome() {
  const shared = useSharedWorshipData();
  const { showReward } = useWorshipReward();

  const settings = shared?.settings;
  const settingsLoaded = !!settings;

  const { data: prayerTimes, isLoading, error } = useTodayPrayerTimes(
    settings?.latitude,
    settings?.longitude,
    settings?.timezone,
    settings?.calculationMethod,
    settings?.madhab,
  );

  /* ── أحداث العبادة → مكافآت award_coins (مراجع حتمية يوم UTC) ────────── */

  /** إتمام صلاة مفروضة: +٣ لكل صلاة (سقف ٥/يوم من قواعد الداتابيز). */
  const completePrayer = useCallback(
    async (prayerId: string) => {
      if (!shared || !shared.user || shared.user.is_anonymous) return;
      const day = todayUtc();
      await shared.recordEvent(
        (d) => ({ ...d, prayers: { ...d.prayers, [prayerId]: true } }),
        "worship_prayer",
        `${day}-${prayerId}`,
        { activity: "prayer", prayer: prayerId, date: day },
        (reward) => showReward(reward.coins),
      );
    },
    [shared, showReward],
  );

  /** إتمام هدف ذكر (تصنيف كامل): +٣ لكل تصنيف (سقف ٣/يوم). */
  const completeDhikrTarget = useCallback(
    async (category: string, count: number) => {
      if (!shared || !shared.user || shared.user.is_anonymous) return;
      const day = todayUtc();
      await shared.recordEvent(
        (day2) => ({
          ...day2,
          adhkar: {
            ...day2.adhkar,
            [category]: { completed: true, count },
          },
        }),
        "worship_adhkar",
        `${day}-${category}`,
        { activity: "adhkar", category, date: day },
        (reward) => showReward(reward.coins),
      );
    },
    [shared, showReward],
  );

  /** إكمال ورد القرآن من قائمة المهام — نفس مرجع اليوم عشان مفيش صرف مزدوج. */
  const completeQuranWird = useCallback(
    async () => {
      if (!shared || !shared.user || shared.user.is_anonymous) return;
      const day = todayUtc();
      const target = settings?.quranDailyTarget ?? 10;
      await shared.recordEvent(
        (d) => ({
          ...d,
          quran: {
            ...d.quran,
            dailyCount: Math.max(d.quran.dailyCount, target),
          },
        }),
        "worship_quran",
        day,
        { activity: "quran-wird", date: day, manual: true },
        (reward) => showReward(reward.coins),
      );
    },
    [shared, showReward, settings?.quranDailyTarget],
  );

  /** معالج الأزرار في «إنجازاتك اليوم». */
  const handleCompleteItem = useCallback(
    (item: DailyProgressItem) => {
      if (item.completed || !item.id) return;
      if (
        ["fajr", "dhuhr", "asr", "maghrib", "isha"].includes(item.id)
      ) {
        void completePrayer(item.id);
      } else if (item.id === "morning_adhkar") {
        void completeDhikrTarget("morning", 33);
      } else if (item.id === "evening_adhkar") {
        void completeDhikrTarget("evening", 33);
      } else if (item.id === "sleep_adhkar") {
        // أذكار النوم حدث تتبّع بدون مكافأة مستقلة — ضمن أذكار اليوم.
        void completeDhikrTarget("sleep", 10);
      } else if (item.id === "quran_wird") {
        void completeQuranWird();
      }
    },
    [completePrayer, completeDhikrTarget, completeQuranWird],
  );

  /* ── الحالات ────────────────────────────────────────────────────────── */
  if (!settingsLoaded || isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-[var(--success)]" />
        <span className="ml-3 text-[var(--text-muted)]">جاري تحميل مواقيت الصلاة…</span>
      </div>
    );
  }

  if (error || !shared) {
    return (
      <div className="py-12 text-center">
        <p className="text-[var(--warning-ink)]">⚠️ {error ?? "تعذر تحميل بيانات العبادة."}</p>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 rounded-lg bg-[var(--success)] px-4 py-2 text-[var(--on-accent)] transition-colors hover:bg-[var(--success-hover)]"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  const progress = shared.progress;
  const completedPrayers = new Set(
    Object.entries(progress.prayers)
      .filter(([, v]) => v)
      .map(([k]) => k),
  );
  const morningCount = progress.adhkar["morning"]?.count ?? 0;
  const eveningCount = progress.adhkar["evening"]?.count ?? 0;
  const morningCompleted =
    progress.adhkar["morning"]?.completed ||
    (shared.summary?.cloud.adhkar["morning"] ?? 0) >= 33;
  const eveningCompleted =
    progress.adhkar["evening"]?.completed ||
    (shared.summary?.cloud.adhkar["evening"] ?? 0) >= 33;

  const quranDailyCount = progress.quran.dailyCount;
  const quranTarget = settings!.quranDailyTarget;
  const quranWirdDone = quranDailyCount >= quranTarget && quranTarget > 0;

  const nextPrayerIndex = prayerTimes?.times?.findIndex((p) => p.isNext) ?? 0;
  const dailyProgressItems = generateDailyProgressItems(
    prayerTimes?.times?.map((p) => p.time) ?? [],
    nextPrayerIndex >= 0 ? nextPrayerIndex : 0,
    completedPrayers,
    new Set<string>(
      [
        morningCompleted ? "morning" : null,
        eveningCompleted ? "evening" : null,
      ].filter((x): x is string => !!x),
    ),
  );

  const currentDate = new Date().toLocaleDateString("ar-EG", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const prayersDoneCount = ["fajr", "dhuhr", "asr", "maghrib", "isha"].filter(
    (p) => completedPrayers.has(p),
  ).length;

  return (
    <>
      {/* Header / Greeting */}
      <Reveal index={0}>
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-[var(--text)]">
              السلام عليكم، {shared.profile?.name ?? ""} 👋
            </h1>
            <Link
              href="/worship/settings"
              aria-label="إعدادات العبادات"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] text-[var(--text-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] hover:text-[var(--text)]"
            >
              ⚙️
            </Link>
          </div>
          <p className="text-[var(--success-ink)]">
            نسأل الله لك يومًا مباركًا مليئًا بالطاعات والتوفيق
          </p>
          <div className="flex flex-wrap items-center gap-4 text-sm text-[var(--text-muted)]">
            <span>📅 {currentDate}</span>
            <span>🌙 {prayerTimes?.hijriDate}</span>
            <span>📍 {prayerTimes?.location ?? "غير محدد"}</span>
          </div>
        </section>
      </Reveal>

      {/* ملخص النهارده — كل الأرقام من الداتابيز */}
      <Reveal index={1}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-[var(--text)]">عباداتي اليوم</h2>
          <div className="flex flex-wrap items-center gap-3 text-left">
            {shared.isCloudReady && (
              <>
                <span className="rounded-full border border-[color-mix(in_srgb,var(--warning)_25%,transparent)] bg-[color-mix(in_srgb,var(--warning)_7%,transparent)] px-3 py-1 font-mono text-sm font-bold text-[var(--warning-ink)]">
                  🪙 <bdi>{shared.coinsBalance}</bdi>
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  اليوم: <bdi>+{shared.coinsToday}</bdi> 🪙
                </span>
                <span className="text-xs text-[var(--warning-ink)]">
                  🔥 سلسلة <bdi>{shared.streak}</bdi> يوم
                </span>
              </>
            )}
            <span className="font-mono font-bold text-[var(--success-ink)]">
              {getDailyPercent(
                prayersDoneCount,
                morningCompleted,
                eveningCompleted,
                Math.min(quranDailyCount, Math.max(quranTarget, 1)),
                quranTarget,
              )}
              %
            </span>
            <span className="text-xs text-[var(--text-muted)]"> مكتمل</span>
          </div>
        </div>
      </Reveal>

      {/* Next Prayer — HERO CARD */}
      <Reveal index={2}>
        <NextPrayerCard
          prayer={prayerTimes?.nextPrayer ?? null}
          location={prayerTimes?.location ?? "غير محدد"}
        />
      </Reveal>

      {/* Today's Worship Quick Cards */}
      <Reveal index={3}>
        <TodaysWorshipCards
          prayerProgress={{
            current: prayersDoneCount,
            target: 5,
            completed: prayersDoneCount >= 5,
          }}
          adhkarProgress={{
            current: morningCount + eveningCount,
            target: 66,
            completed: morningCompleted && eveningCompleted,
          }}
          quranProgress={{
            current: quranDailyCount,
            target: quranTarget,
            completed: quranWirdDone,
            surahName: "البقرة",
          }}
        />
      </Reveal>

      {/* Quran Daily Wird Card */}
      <Reveal index={4}>
        <QuranWirdCard
          surahName="Al-Baqarah"
          arabicSurahName="سورة البقرة"
          currentAyah={quranDailyCount}
          targetAyah={quranTarget}
          totalAyahs={286}
          progress={
            quranTarget > 0 ? (quranDailyCount / quranTarget) * 100 : 0
          }
          juzNumber={1}
          onContinue={() => {
            window.location.href = "/worship/quran";
          }}
          index={0}
        />
      </Reveal>

      {/* Daily Progress Tracker — أزرار إتمام حقيقية */}
      <Reveal index={5}>
        <DailyProgress
          items={dailyProgressItems}
          title="إنجازاتك اليوم"
          subtitle="اضغط على أي عبادة لتسجيل إتمامها — المكافأة بتتأكد من السيرفر"
          onCompleteItem={handleCompleteItem}
        />
      </Reveal>

      {/* Full prayer times list */}
      <Reveal index={6}>
        {prayerTimes && (
          <PrayerTimesList
            data={prayerTimes}
            onSettingsClick={() => {
              window.location.href = "/worship/settings";
            }}
          />
        )}
      </Reveal>

      {/* Tasbih counter + Qibla direction */}
      <div id="tasbih" className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <TasbihCounter index={7} />
        <QiblaCard index={8} />
      </div>

      {/* Quick Actions */}
      <Reveal index={9}>
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-[var(--text)]">الوصول السريع</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Link href="/worship/quran">
              <button className="flex w-full flex-col items-center gap-2 rounded-2xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--text)_2%,transparent)] p-4 text-center transition-all hover:border-[color-mix(in_srgb,var(--success-ink)_20%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)]">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] text-xl text-[var(--success-ink)]">
                  📖
                </span>
                <span className="text-sm font-medium text-[var(--text)]">القرآن</span>
              </button>
            </Link>
            <Link href="/worship/adhkar">
              <button className="flex w-full flex-col items-center gap-2 rounded-2xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--text)_2%,transparent)] p-4 text-center transition-all hover:border-[color-mix(in_srgb,var(--success)_20%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)]">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-xl text-[var(--success)]">
                  🤲
                </span>
                <span className="text-sm font-medium text-[var(--text)]">الأذكار</span>
              </button>
            </Link>
            <Link href="/worship/prayer-times">
              <button className="flex w-full flex-col items-center gap-2 rounded-2xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--text)_2%,transparent)] p-4 text-center transition-all hover:border-[color-mix(in_srgb,var(--warning)_20%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)]">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] text-xl text-[var(--warning-ink)]">
                  🕌
                </span>
                <span className="text-sm font-medium text-[var(--text)]">مواقيت الصلاة</span>
              </button>
            </Link>
            <Link href="/worship#tasbih">
              <button className="flex w-full flex-col items-center gap-2 rounded-2xl border border-[var(--border)] bg-[color-mix(in_srgb,var(--text)_2%,transparent)] p-4 text-center transition-all hover:border-[color-mix(in_srgb,var(--success-ink)_20%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)]">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] text-xl text-[var(--success-ink)]">
                  📿
                </span>
                <span className="text-sm font-medium text-[var(--text)]">التسبيح</span>
              </button>
            </Link>
          </div>
        </section>
      </Reveal>

      {/* Reward rules hint */}
      <Reveal index={10}>
        <p className="pb-2 text-center text-xs text-[color-mix(in_srgb,var(--text-muted)_70%,transparent)]">
          🪙 الصلاة +{WORSHIP_REWARD_LABELS.worship_prayer} • هدف ذكر +
          {WORSHIP_REWARD_LABELS.worship_adhkar} • ورد القرآن +
          {WORSHIP_REWARD_LABELS.worship_quran}
        </p>
      </Reveal>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* نسبة الإنجاز اليومية — محسوبة من التقدّم الفعلي                              */
/* -------------------------------------------------------------------------- */

function getDailyPercent(
  prayers: number,
  morning: boolean,
  evening: boolean,
  quranRead: number,
  quranTarget: number,
): number {
  const score =
    (Math.min(prayers, 5) / 5) * 40 +
    ((morning ? 1 : 0) + (evening ? 1 : 0)) * (25 / 2) +
    (quranTarget > 0 ? Math.min(quranRead / quranTarget, 1) * 20 : 0);
  return Math.round(Math.max(0, Math.min(100, score)));
}
