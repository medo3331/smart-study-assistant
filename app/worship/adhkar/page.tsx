"use client";

import { useCallback, useMemo, useState } from "react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Reveal } from "@/components/ui/Reveal";
import { AdhkarCategoryCard } from "@/components/worship/AdhkarCategoryCard";
import { AdhkarReader } from "@/components/worship/AdhkarReader";
import {
  WorshipChrome,
  useSharedWorshipData,
  useWorshipReward,
} from "@/components/worship/WorshipChrome";
import { ADHKAR_BY_CATEGORY, getAdhkarTotal } from "@/lib/islamic/adhkar-data";
import { ADHKAR_CATEGORY_INFO } from "@/lib/islamic/adhkar";
import { localWorshipDate } from "@/lib/islamic/worship-progress";
import type { WorshipDayRecord } from "@/lib/islamic/worship-progress";
import type { AdhkarCategory } from "@/lib/islamic/types";
import Link from "next/link";
import {
  ArrowLeft,
  Sun,
  Moon,
  Repeat,
  Sparkles,
  Landmark,
} from "lucide-react";

/**
 * Adhkar Page — /worship/adhkar
 *
 * التقدّم المعروض من تقدّم المستخدم الحقيقي (محلي + سحابي)، والقارئ بيسجّل
 * الإتمام في الداتابيز ويصرف المكافأة بعد تأكيد السيرفر.
 */
export default function AdhkarPage() {
  return (
    <WorshipChrome>
      <AdhkarHome />
    </WorshipChrome>
  );
}

function AdhkarHome() {
  const shared = useSharedWorshipData();
  const { showReward } = useWorshipReward();
  const [openCategory, setOpenCategory] = useState<AdhkarCategory | null>(null);

  /** عدّاد كل تصنيف: أقصى المحلي والسحابي. */
  const counts = useMemo(() => {
    const out: Record<AdhkarCategory, number> = {
      morning: 0,
      evening: 0,
      "after-prayer": 0,
      sleep: 0,
      general: 0,
    };
    if (!shared) return out;
    const local = shared.progress.adhkar;
    const cloud = shared.summary?.cloud.adhkar ?? {};
    for (const key of Object.keys(out) as AdhkarCategory[]) {
      out[key] = Math.max(local[key]?.count ?? 0, cloud[key] ?? 0);
    }
    return out;
  }, [shared]);

  const categories = [
    "morning",
    "evening",
    "after-prayer",
    "sleep",
    "general",
  ] as const;

  const saveCategoryProgress = useCallback(
    (category: AdhkarCategory, itemCounts: Record<string, number>, completed: boolean) => {
      shared?.updateProgress((day) => {
        const count = Object.values(itemCounts).reduce((sum, value) => sum + value, 0);
        return {
          ...day,
          adhkar: {
            ...day.adhkar,
            [category]: { completed, count, itemCounts },
          },
        };
      });
    },
    [shared],
  );

  const handleComplete = useCallback(
    (category: AdhkarCategory, itemCounts: Record<string, number>) => {
      if (!shared) return;
      const localDay = localWorshipDate(new Date(), shared.settings.timezone);
      const totalCount = Object.values(itemCounts).reduce((sum, value) => sum + value, 0);
      const mutator = (record: WorshipDayRecord) => ({
        ...record,
        adhkar: {
          ...record.adhkar,
          [category]: { completed: true, count: totalCount, itemCounts },
        },
      });
      if (!shared.user || shared.user.is_anonymous) {
        shared.updateProgress(mutator);
        return;
      }
      void shared.recordEvent(
        mutator,
        "worship_adhkar",
        `${localDay}-${category}`,
        { activity: "adhkar", category, date: localDay },
        (reward) => showReward(reward.coins),
      );
    },
    [shared, showReward],
  );

  if (openCategory) {
    return (
      <Reveal index={0}>
        <div className="flex flex-col">
          <AdhkarReader
            adhkar={ADHKAR_BY_CATEGORY[openCategory]}
            category={openCategory}
            initialCounts={shared?.progress.adhkar[openCategory]?.itemCounts}
            onProgressChange={(itemCounts, completed) =>
              saveCategoryProgress(openCategory, itemCounts, completed)
            }
            onComplete={(itemCounts) => handleComplete(openCategory, itemCounts)}
            onBack={() => setOpenCategory(null)}
          />
        </div>
      </Reveal>
    );
  }

  return (
    <>
      {/* Header */}
      <Reveal index={0}>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-[var(--text)]">الأذكار</h1>
            <p className="mt-1 text-[var(--text-muted)]">
              أذكار الصباح والمساء والنوم وبعد الصلاة
            </p>
          </div>
          <Link href="/worship" className={backLinkClass}>
            <ArrowLeft size={18} aria-hidden />
            <span>عباداتي</span>
          </Link>
        </div>
      </Reveal>

      {/* Category Grid */}
      <Reveal index={1}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat, index) => {
            const adhkar = ADHKAR_BY_CATEGORY[cat];
            const info = ADHKAR_CATEGORY_INFO[cat];
            const totalCounts = getAdhkarTotal(cat);
            const completedCounts = counts[cat];
            const isDone =
              completedCounts >= totalCounts && totalCounts > 0;
            const iconMap: Record<string, any> = {
              sunrise: Sun,
              sunset: Moon,
              repeat: Repeat,
              moon: Moon,
              sparkles: Sparkles,
            };
            const CategoryIcon = iconMap[info.icon] || Sparkles;

            return (
              <button
                type="button"
                key={cat}
                onClick={() => setOpenCategory(cat)}
                className="text-right"
              >
                <AdhkarCategoryCard
                  category={cat}
                  index={index}
                  label={info.label}
                  description={info.description}
                  icon={CategoryIcon}
                  color={info.color}
                  bg={info.color.replace("text-", "bg-").replace("]", "/15]")}
                  progress={
                    totalCounts > 0
                      ? (completedCounts / totalCounts) * 100
                      : 0
                  }
                  completed={isDone}
                  count={completedCounts}
                  total={totalCounts}
                  href="#"
                />
              </button>
            );
          })}
        </div>
      </Reveal>

      {/* Info Card */}
      <Reveal index={2}>
        <GlassCard className="p-6">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-[var(--success-ink)]">
              <Landmark size={24} aria-hidden />
            </div>
            <div>
              <h3 className="mb-2 text-lg font-bold text-[var(--text)]">عن الأذكار</h3>
              <p className="leading-relaxed text-[var(--text)]">
                الأذكار هي كلماتٌ يذُكر بها العبدُ ربه سبحانه وتعالى في أوقاتٍ
                مخصوصة، وقد جاءت بها السنّة النبوية المطهرة. المحافظة عليها
                سببٌ للطمأنينة والبركة في الوقت والعمل، وحفظٌ من كل سوء.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="rounded-full bg-[color-mix(in_srgb,var(--success)_15%,transparent)] px-3 py-1 text-xs text-[var(--success-ink)]">
                  مصادر معتمدة
                </span>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] px-3 py-1 text-xs text-[var(--success-ink)]">
                  بدون إنترنت
                </span>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] px-3 py-1 text-xs text-[var(--warning-ink)]">
                  عداد تفاعلي
                </span>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] px-3 py-1 text-xs text-[var(--success-ink)]">
                  تتبع التقدم على حسابك
                </span>
              </div>
            </div>
          </div>
        </GlassCard>
      </Reveal>
    </>
  );
}

const backLinkClass =
  "flex items-center gap-1 text-sm text-[var(--success-ink)] transition-colors hover:text-[var(--success)]";
