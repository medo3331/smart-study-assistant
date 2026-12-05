"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/Button";
import { IconBadge } from "@/components/ui/IconBadge";
import { ProgressRing } from "@/components/ui/ProgressRing";
import type { PrayerTime } from "@/lib/islamic/types";
import { formatTimeRemaining } from "@/lib/islamic/prayer-times";
import { Moon, Clock, MapPin, ChevronRight } from "lucide-react";
import Link from "next/link";

interface NextPrayerCardProps {
  prayer: PrayerTime | null;
  location: string;
}

/**
 * Next Prayer Card with live countdown
 * Updates every second without causing unnecessary re-renders
 * by isolating the countdown state
 */
export function NextPrayerCard({ prayer, location }: NextPrayerCardProps) {
  // لحظة "الآن" الحيّة — بتتحدّث كل ثانية وبتتعوض فورًا لما التبويب يرجع،
  // فالعدّاد وتقدّم اليوم بيترسموا دايمًا من Date.now() الحالي (بدون drift تراكمي).
  const [now, setNow] = useState(() => Date.now());

  // تحديث العدّاد كل ثانية — الحساب من التاريخ المطلق للصلاة في كل tick
  // (مش إنقاص متغير) فحتى لو المؤقت اتقفل في الخلفية أول tick بعد الرجوع يظبط نفسه.
  useEffect(() => {
    if (!prayer) return;

    const updateNow = () => setNow(Date.now());

    // تحديث فوري أول ما يتركّب أو تتغير الصلاة القادمة
    updateNow();

    // تعويض drift: لو التبويب كان مخفي والمؤقت متأخر، الرجوع بيحدّث فورًا
    const handleVisibility = () => {
      if (document.visibilityState === "visible") updateNow();
    };
    document.addEventListener("visibilitychange", handleVisibility);

    // تحديث كل ثانية
    const interval = setInterval(updateNow, 1000);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [prayer]);

  if (!prayer) {
    return (
      <GlassCard className="p-6">
        <div className="text-center text-[var(--text-muted)]">
          <p>جاري تحميل مواقيت الصلاة...</p>
        </div>
      </GlassCard>
    );
  }

  // المتبقي بيتحسب من اللحظة الحيّة — formatTimeRemaining بياخد التاريخ المطلق
  // للصلاة فيحسب الفرق من now نفسه (تعويض drift) بدون حالة منفصلة قديمة.
  const timeRemaining = formatTimeRemaining(prayer.timestamp);

  // Calculate progress through the day (0-100) — من اللحظة الحيّة
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;
  const dayProgress = Math.max(0, Math.min(100, ((now - dayStart) / (dayEnd - dayStart)) * 100));

  return (
    <GlassCard glow className="p-6 relative overflow-hidden">
      {/* Background subtle pattern */}
      <div className="absolute inset-0 bg-gradient-to-br from-[color-mix(in_srgb,var(--success)_5%,transparent)] via-transparent to-[color-mix(in_srgb,var(--success-ink)_5%,transparent)]" aria-hidden />
      
      <div className="relative z-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <IconBadge icon={Moon} color="text-[var(--success)]" bg="bg-[color-mix(in_srgb,var(--success)_15%,transparent)]" size={44} />
            <div>
              <p className="text-sm text-[var(--text-muted)]">الصلاة القادمة</p>
              <p className="text-lg font-bold text-[var(--text)]">{prayer.arabicName}</p>
            </div>
          </div>
          <div className="text-left">
            <p className="text-xs text-[var(--text-muted)]">{location}</p>
            <p className="text-xs text-[var(--success)] font-medium">متبقي {timeRemaining}</p>
          </div>
        </div>

        {/* Main Countdown Display */}
        <div className="flex items-center justify-between gap-6">
          {/* Progress Ring */}
          <div className="flex-shrink-0">
            <ProgressRing
              pct={dayProgress}
              size={140}
              stroke={10}
              color="var(--success)"
              centerLabel={prayer.time}
              className="relative"
            />
          </div>

          {/* Details */}
          <div className="flex-1 min-w-0 space-y-4">
            <div className="flex items-center gap-3 text-[var(--text)]">
              <IconBadge icon={Clock} color="text-[var(--success-ink)]" bg="bg-[color-mix(in_srgb,var(--success)_10%,transparent)]" size={36} />
              <div>
                <p className="text-sm font-medium text-[var(--text)]">وقت الصلاة</p>
                <p className="text-lg font-mono font-bold text-[var(--success-ink)]">{prayer.time}</p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-[var(--text)]">
              <IconBadge icon={MapPin} color="text-[var(--success-ink)]" bg="bg-[color-mix(in_srgb,var(--success-ink)_10%,transparent)]" size={36} />
              <div>
                <p className="text-sm font-medium text-[var(--text)]">الموقع</p>
                <p className="text-sm text-[var(--text-muted)] truncate">{location}</p>
              </div>
            </div>

            {/* Progress bar for day */}
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[var(--text-muted)]">بداية اليوم</span>
                <span className="text-[var(--text-muted)]">{Math.round(dayProgress)}%</span>
                <span className="text-[var(--text-muted)]">نهاية اليوم</span>
              </div>
              <div className="h-2 bg-[color-mix(in_srgb,var(--text)_6%,transparent)] rounded-full overflow-hidden">
                <motion.div
                  className="h-full bg-gradient-to-r from-[var(--success)] to-[var(--success-ink)] rounded-full"
                  initial={{ width: 0 }}
                  animate={{ width: `${dayProgress}%` }}
                  transition={{ duration: 1.5, ease: "easeOut" }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* CTA Button */}
        <div className="mt-6 pt-4 border-t border-[var(--border)]">
          <Link href="/worship/prayer-times">
            <Button variant="ghost" icon={ChevronRight} iconPosition="end" className="w-full">
              عرض مواقيت الصلاة
            </Button>
          </Link>
        </div>
      </div>
    </GlassCard>
  );
}