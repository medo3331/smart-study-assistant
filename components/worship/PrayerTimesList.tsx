"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { GlassCard } from "@/components/ui/GlassCard";
import { IconBadge } from "@/components/ui/IconBadge";
import { Reveal } from "@/components/ui/Reveal";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { PrayerTime, PrayerTimesData } from "@/lib/islamic/types";
import { formatTimeRemaining } from "@/lib/islamic/prayer-times";
import {
  Sun,
  Moon,
  Sunrise,
  MapPin,
  Calendar,
  CheckCircle2,
  Settings,
  ChevronDown,
  Bell,
  Globe,
  type LucideIcon,
} from "lucide-react";

interface PrayerTimesListProps {
  data: PrayerTimesData;
  completedPrayers?: ReadonlySet<string>;
  onCompletePrayer?: (prayer: string) => void;
  onSettingsClick?: () => void;
}

/**
 * Full Prayer Times Display
 * Shows all 5 prayers + sunrise with next prayer highlighted
 */
export function PrayerTimesList({
  data,
  completedPrayers = new Set<string>(),
  onCompletePrayer,
  onSettingsClick,
}: PrayerTimesListProps) {
  const [showDetails, setShowDetails] = useState(false);

  // نبضة كل دقيقة: نصوص «المتبقي» وأختام «القادمة/الآن» بتتحسب من nowMs
  // وقت الرسم — النبضة بتخلي القائمة تعيد رسم نفسها بالمعلومة المحدّثة،
  // والرجوع للتبويب بيرفع النبضة فورًا (تعويض drift).
  // nowMs في state بدل Date.now() المباشر وقت الرندر (مخالف لقواعد purity).
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        setNowMs(Date.now());
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const prayerIcons: Record<string, LucideIcon> = {
    Fajr: Sun,
    Sunrise: Sunrise,
    Dhuhr: Sun,
    Asr: Sun,
    Maghrib: Moon,
    Isha: Moon,
  };

  const prayerColors: Record<string, { color: string; bg: string }> = {
    Fajr: { color: "text-[var(--warning)]", bg: "bg-[var(--warning)]/15" },
    Sunrise: { color: "text-[var(--warning)]", bg: "bg-[var(--warning)]/15" },
    Dhuhr: { color: "text-[var(--success-ink)]", bg: "bg-[var(--success-ink)]/15" },
    Asr: { color: "text-[var(--info)]", bg: "bg-[var(--info)]/15" },
    Maghrib: { color: "text-[var(--warning)]", bg: "bg-[var(--warning)]/15" },
    Isha: { color: "text-[var(--success)]", bg: "bg-[var(--success)]/15" },
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <Reveal index={0}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-[var(--white)]">مواقيت الصلاة</h2>
            <p className="text-sm text-[var(--text-muted)]">{data.location}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" icon={Settings} onClick={onSettingsClick} aria-label="إعدادات الصلاة">
              <span className="sr-only">إعدادات الصلاة</span>
            </Button>
          </div>
        </div>
      </Reveal>

      {/* Date & Location Info */}
      <Reveal index={1}>
        <GlassCard className="p-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
            <div className="p-3 rounded-xl bg-[var(--panel-tint)]">
              <IconBadge icon={Calendar} color="text-[var(--success-ink)]" bg="bg-[var(--success)]/15" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">التاريخ الميلادي</p>
              <p className="font-mono font-medium text-[var(--white)]">{new Date(`${data.date}T12:00:00Z`).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</p>
            </div>
            <div className="p-3 rounded-xl bg-[var(--panel-tint)]">
              <IconBadge icon={Calendar} color="text-[var(--success-ink)]" bg="bg-[var(--success-ink)]/15" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">التاريخ الهجري</p>
              <p className="font-mono font-medium text-[var(--white)]" dir="ltr">{data.hijriDate}</p>
            </div>
            <div className="p-3 rounded-xl bg-[var(--panel-tint)]">
              <IconBadge icon={MapPin} color="text-[var(--warning)]" bg="bg-[var(--warning)]/15" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">الموقع</p>
              <p className="text-sm font-medium text-[var(--white)] truncate">{data.location}</p>
            </div>
            <div className="p-3 rounded-xl bg-[var(--panel-tint)]">
              <IconBadge icon={Settings} color="text-[var(--success)]" bg="bg-[var(--success)]/15" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">طريقة الحساب</p>
              <p className="text-xs font-medium text-[var(--white)] truncate">{data.calculationMethod}</p>
            </div>
          </div>

          {/* Expandable Details */}
          <Button
            variant="ghost"
            className="w-full mt-4 justify-center gap-2"
            onClick={() => setShowDetails(!showDetails)}
            aria-expanded={showDetails}
          >
            <IconBadge icon={Globe} color="text-[var(--text-muted)]" bg="bg-[var(--tag-bg)]" size={28} />
            <span className="text-sm text-[var(--text-muted)]">تفاصيل الحساب</span>
            <ChevronDown size={16} className={cn("transition-transform", showDetails && "rotate-180")} aria-hidden />
          </Button>

          {showDetails && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="mt-4 space-y-3 text-sm text-[var(--text-muted)] border-t border-[var(--line)] pt-4"
            >
              <div className="flex justify-between">
                <span>المذهب</span>
                <span className="text-[var(--white)] font-medium">{data.madhab}</span>
              </div>
              <div className="flex justify-between">
                <span>المنطقة الزمنية</span>
                <span className="text-[var(--white)] font-medium font-mono">{data.timezone || "غير محددة"}</span>
              </div>
            </motion.div>
          )}
        </GlassCard>
      </Reveal>

      {/* Prayer Times List */}
      <Reveal index={2}>
        <div className="space-y-2" role="list" aria-label="قائمة مواقيت الصلاة">
          {data.times.map((prayer, index) => (
            <PrayerTimeRow
              key={prayer.name}
              prayer={prayer}
              icons={prayerIcons}
              colors={prayerColors}
              index={index}
              completed={completedPrayers.has(prayer.name.toLowerCase())}
              onComplete={
                prayer.name !== "Sunrise" && prayer.timestamp <= nowMs && onCompletePrayer
                  ? () => onCompletePrayer(prayer.name.toLowerCase())
                  : undefined
              }
            />
          ))}
        </div>
      </Reveal>

      {/* Next Prayer Highlight */}
      {data.nextPrayer && (
        <Reveal index={3}>
          <GlassCard className="p-4 border-[var(--success)]/30 bg-[var(--success)]/5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--success)]/20 text-[var(--success)]">
                  <Bell size={24} aria-hidden />
                </div>
                <div>
                  <p className="text-sm text-[var(--success-ink)] font-medium">الصلاة القادمة</p>
                  <p className="text-xl font-bold text-[var(--white)]">{data.nextPrayer.arabicName}</p>
                </div>
              </div>
              <div className="text-left">
                <p className="text-2xl font-mono font-bold text-[var(--success-ink)]">{data.nextPrayer.time}</p>
                <p className="text-xs text-[var(--text-muted)]">متبقي: {formatTimeRemaining(data.nextPrayer.timestamp)}</p>
              </div>
            </div>
          </GlassCard>
        </Reveal>
      )}
    </div>
  );
}

interface PrayerTimeRowProps {
  prayer: PrayerTime;
  icons: Record<string, LucideIcon>;
  colors: Record<string, { color: string; bg: string }>;
  index: number;
  completed?: boolean;
  onComplete?: () => void;
}

function PrayerTimeRow({ prayer, icons, colors, index, completed = false, onComplete }: PrayerTimeRowProps) {
  const Icon = icons[prayer.name] || Sun;
  const { color, bg } = colors[prayer.name] || { color: "text-[var(--text-muted)]", bg: "bg-[var(--tag-bg)]" };
  const isNext = prayer.isNext;
  const isCurrent = prayer.isCurrent;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05 }}
      className={cn(
        "relative flex items-center gap-4 p-4 rounded-2xl transition-all",
        isNext
          ? "bg-[var(--success)]/5 border border-[var(--success)]/30 shadow-[0_0_20px_rgba(124,92,255,0.15)]"
          : isCurrent
            ? "bg-[var(--success-ink)]/5 border border-[var(--success-ink)]/30"
            : "bg-[var(--panel-tint)] border border-[var(--line)] hover:bg-[var(--tag-bg)]"
      )}
      role="listitem"
    >
      {/* Next/Current indicator */}
      {isNext && (
        <div className="absolute -right-3 top-1/2 -translate-y-1/2">
          <span className="px-2 py-1 rounded-full bg-[var(--success)] text-[var(--on-accent)] text-xs font-bold">
            القادمة
          </span>
        </div>
      )}
      {isCurrent && !isNext && (
        <div className="absolute -right-3 top-1/2 -translate-y-1/2">
          <span className="px-2 py-1 rounded-full bg-[var(--success-ink)] text-[color-mix(in srgb, var(--success) 12%, var(--bg))] text-xs font-bold">
            الآن
          </span>
        </div>
      )}

      {/* Prayer Icon */}
      <IconBadge icon={Icon} color={color} bg={bg} size={48} />

      {/* Prayer Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className={cn(
            "text-lg font-bold",
            isNext ? "text-[var(--success-ink)]" : isCurrent ? "text-[var(--success-ink)]" : "text-[var(--white)]"
          )}>
            {prayer.arabicName}
          </p>
          <p className="text-xs text-[var(--text-muted)] font-mono">{prayer.name}</p>
        </div>
        {isNext && (
          <p className="text-xs text-[var(--success)] mt-1">متبقي {formatTimeRemaining(prayer.timestamp)}</p>
        )}
      </div>

      {prayer.name !== "Sunrise" && onComplete && (
        <button
          type="button"
          onClick={onComplete}
          disabled={completed}
          aria-label={completed ? `تم تسجيل ${prayer.arabicName}` : `تسجيل إتمام ${prayer.arabicName}`}
          className={cn(
            "rounded-xl border px-3 py-2 text-xs font-medium transition-colors",
            completed
              ? "border-[var(--info)]/30 bg-[var(--info)]/10 text-[var(--info)]"
              : "border-[var(--line)] text-[var(--text)] hover:border-[var(--info)]/30 hover:text-[var(--info)]",
          )}
        >
          {completed ? <CheckCircle2 size={18} aria-hidden /> : "سجلت الصلاة"}
        </button>
      )}

      {/* Time */}
      <div className="text-left">
        <p className={cn(
          "text-xl font-mono font-bold",
          isNext ? "text-[var(--success-ink)]" : isCurrent ? "text-[var(--success-ink)]" : "text-[var(--white)]"
        )}>
          {prayer.time}
        </p>
        <p className="text-xs text-[var(--text-muted)]">الساعة</p>
      </div>
    </motion.div>
  );
}