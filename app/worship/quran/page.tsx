"use client";

import { useEffect } from "react";
import { QuranReader } from "@/components/worship/QuranReader";
import { ReciterSelector } from "@/components/worship/ReciterSelector";
import {
  WorshipChrome,
  useSharedWorshipData,
  useWorshipReward,
} from "@/components/worship/WorshipChrome";
import { SoundLibrary } from "@/app/dashboard/components/SoundLibrary";
import { THEME_STYLES } from "@/app/dashboard/components/theme-helpers";
import { localWorshipDate, computeQuranWordProgress, isQuranWordUnit, type QuranWordUnit } from "@/lib/islamic/worship-progress";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * Quran Reader Page — /worship/quran
 *
 * القراءة بتتحفظ على حساب المستخدم (موضع + عدّاد آيات النهارده)، وبلوغ
 * الورد/مضاعفة الهدف بيصرف مكافأة مؤكدة من السيرفر.
 */
export default function QuranPage() {
  return (
    <WorshipChrome>
      <QuranHome />
    </WorshipChrome>
  );
}

function QuranHome() {
  const shared = useSharedWorshipData();
  const { showReward } = useWorshipReward();

  const target = shared?.settings.quranDailyTarget ?? 10;
  const readToday = shared?.progress.quran.dailyCount ?? 0;

  // ورد اليوم بالوحدة المختارة (آيات | صفحات | أرباع | أحزاب | أجزاء) — db/122.
  const wordUnit: QuranWordUnit = isQuranWordUnit(shared?.settings.quranWordUnit)
    ? (shared!.settings.quranWordUnit as QuranWordUnit)
    : "ayat";
  const wordTargetAmount =
    wordUnit === "ayat"
      ? target
      : typeof shared?.settings.quranWordAmount === "number" && shared.settings.quranWordAmount >= 1
        ? shared.settings.quranWordAmount
        : 1;
  const wordProgress = computeQuranWordProgress(readToday, wordUnit, wordTargetAmount);

  /* بلوغ ورد القرآن (+٥ مرة واحدة يوميًا) — الداتابيز بتتحقق من الهدف
     المحفوظ وبتمنع التكرار بالمرجع اليومي. */
  useEffect(() => {
    if (!shared || !shared.user || shared.user.is_anonymous) return;
    let cancelled = false;

    void (async () => {
      if (cancelled || target <= 0 || readToday < target) return;
      const day = localWorshipDate(new Date(), shared.settings.timezone);
      await shared.recordEvent(
        () => shared.progress,
        "worship_quran",
        day,
        { activity: "quran", date: day, ayahs: readToday },
        (r) => showReward(r.coins),
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [shared, readToday, target, showReward]);

  return (
    <>
      {/* Header */}
      <div className="flex flex-shrink-0 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)]">القرآن الكريم</h1>
          <p className="mt-1 text-[var(--text-muted)]">
            قراءة وتلاوة وتدبر كتاب الله
            {target > 0 && (
              <span className="mr-2 text-[color-mix(in_srgb,var(--text-muted)_80%,transparent)]">
                • ورد اليوم:{" "}
                <bdi>
                  {wordProgress.completedLabel} / {wordProgress.targetLabel}
                </bdi>
                {wordUnit === "ayat" && " آية"}
              </span>
            )}
          </p>
        </div>
        <Link
          href="/worship"
          className="flex items-center gap-1 text-sm text-[var(--success-ink)] transition-colors hover:text-[var(--success)]"
        >
          <ArrowLeft size={18} aria-hidden />
          <span>عباداتي</span>
        </Link>
      </div>

      {/* Reciter quick-select bar + audio list */}
      <div className="flex-shrink-0">
        <ReciterSelector />

        {/* 🗓️ مكتبة التلاوة: كانت جوه درج الإعدادات في الداشبورد — انتقلت
            هنا (القرآن مكانها الطبيعي جنب الورد والقرّاء). التلاوة بتشتغل
            على المشغّل العائم العام فبتكمل في أي صفحة. */}
        <details className="mt-2 rounded-xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)] border border-[var(--border)]">
          <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold text-[var(--text)] hover:text-[var(--success-ink)] transition-colors marker:content-none">
            🎧 مكتبة التلاوة — كل السور والقرّاء
          </summary>
          <div className="px-3 pb-3">
            <SoundLibrary themeStyles={THEME_STYLES.amber} enabledTabs={["quran"]} />
          </div>
        </details>

        <div className="mt-2 p-2 rounded-xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)] border border-[var(--border)] text-xs text-[var(--text-muted)]">
          <span>قائمة صوتية: </span>
          <span className="text-[var(--success-ink)]">عبد الله بصفر</span>,{" "}
          <span className="text-[var(--success-ink)]">مشاري العفاسي</span>,{" "}
          <span className="text-[var(--warning-ink)]">سعد الغامدي</span>
        </div>
      </div>

      {/* Quran Reader */}
      <div className="flex-1 overflow-hidden">
        <QuranReader
          initialSurahId={2}
          onProgressUpdate={() => {
            // الحفظ والمكافآت جوّه QuranReader عبر useQuranProgress المحدَّثة.
          }}
        />
      </div>
    </>
  );
}
