"use client";

import { useState } from "react";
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
  Settings,
  ChevronDown,
  Bell,
  Globe,
} from "lucide-react";

interface PrayerTimesListProps {
  data: PrayerTimesData;
  onSettingsClick?: () => void;
}

/**
 * Full Prayer Times Display
 * Shows all 5 prayers + sunrise with next prayer highlighted
 */
export function PrayerTimesList({ data, onSettingsClick }: PrayerTimesListProps) {
  const [showDetails, setShowDetails] = useState(false);

  const prayerIcons: Record<string, any> = {
    Fajr: Sun,
    Sunrise: Sunrise,
    Dhuhr: Sun,
    Asr: Sun,
    Maghrib: Moon,
    Isha: Moon,
  };

  const prayerColors: Record<string, { color: string; bg: string }> = {
    Fajr: { color: "text-[var(--warning-ink)]", bg: "bg-[color-mix(in_srgb,var(--warning)_15%,transparent)]" },
    Sunrise: { color: "text-[var(--warning-ink)]", bg: "bg-[color-mix(in_srgb,var(--warning)_15%,transparent)]" },
    Dhuhr: { color: "text-[var(--success-ink)]", bg: "bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)]" },
    Asr: { color: "text-[var(--info-ink)]", bg: "bg-[color-mix(in_srgb,var(--info)_15%,transparent)]" },
    Maghrib: { color: "text-[var(--warning-ink)]", bg: "bg-[color-mix(in_srgb,var(--warning)_15%,transparent)]" },
    Isha: { color: "text-[var(--success)]", bg: "bg-[color-mix(in_srgb,var(--success)_15%,transparent)]" },
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <Reveal index={0}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-[var(--text)]">مواقيت الصلاة</h2>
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
            <div className="p-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)]">
              <IconBadge icon={Calendar} color="text-[var(--success-ink)]" bg="bg-[color-mix(in_srgb,var(--success)_15%,transparent)]" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">التاريخ الميلادي</p>
              <p className="font-mono font-medium text-[var(--text)]">{new Date(data.date).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
            </div>
            <div className="p-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)]">
              <IconBadge icon={Calendar} color="text-[var(--success-ink)]" bg="bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)]" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">التاريخ الهجري</p>
              <p className="font-mono font-medium text-[var(--text)]" dir="ltr">{data.hijriDate}</p>
            </div>
            <div className="p-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)]">
              <IconBadge icon={MapPin} color="text-[var(--warning-ink)]" bg="bg-[color-mix(in_srgb,var(--warning)_15%,transparent)]" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">الموقع</p>
              <p className="text-sm font-medium text-[var(--text)] truncate">{data.location}</p>
            </div>
            <div className="p-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)]">
              <IconBadge icon={Settings} color="text-[var(--success)]" bg="bg-[color-mix(in_srgb,var(--success)_15%,transparent)]" size={36} />
              <p className="text-xs text-[var(--text-muted)] mt-1">طريقة الحساب</p>
              <p className="text-xs font-medium text-[var(--text)] truncate">{data.calculationMethod}</p>
            </div>
          </div>

          {/* Expandable Details */}
          <Button
            variant="ghost"
            className="w-full mt-4 justify-center gap-2"
            onClick={() => setShowDetails(!showDetails)}
            aria-expanded={showDetails}
          >
            <IconBadge icon={Globe} color="text-[var(--text-muted)]" bg="bg-[color-mix(in_srgb,var(--text)_4%,transparent)]" size={28} />
            <span className="text-sm text-[var(--text-muted)]">تفاصيل الحساب</span>
            <ChevronDown size={16} className={cn("transition-transform", showDetails && "rotate-180")} aria-hidden />
          </Button>

          {showDetails && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="mt-4 space-y-3 text-sm text-[var(--text-muted)] border-t border-[var(--border)] pt-4"
            >
              <div className="flex justify-between">
                <span>المذهب</span>
                <span className="text-[var(--text)] font-medium">{data.madhab}</span>
              </div>
              <div className="flex justify-between">
                <span>خط العرض</span>
                <span className="text-[var(--text)] font-medium font-mono">{data.location}</span>
              </div>
              <div className="flex justify-between">
                <span>خط الطول</span>
                <span className="text-[var(--text)] font-medium font-mono">—</span>
              </div>
              <div className="flex justify-between">
                <span>المنطقة الزمنية</span>
                <span className="text-[var(--text)] font-medium font-mono">Africa/Cairo</span>
              </div>
              <div className="flex justify-between">
                <span>إشعارات الصلاة</span>
                <span className="text-[var(--text)] font-medium">مفعلة</span>
              </div>
              <div className="flex justify-between">
                <span>صوت الأذان</span>
                <span className="text-[var(--text)] font-medium">مفعل</span>
              </div>
              <div className="flex justify-between">
                <span>تنبيه قبل الصلاة</span>
                <span className="text-[var(--text)] font-medium font-mono">10 دقائق</span>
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
            />
          ))}
        </div>
      </Reveal>

      {/* Next Prayer Highlight */}
      {data.nextPrayer && (
        <Reveal index={3}>
          <GlassCard className="p-4 border-[color-mix(in_srgb,var(--success)_30%,transparent)] bg-[color-mix(in_srgb,var(--success)_5%,transparent)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success)_20%,transparent)] text-[var(--success)]">
                  <Bell size={24} aria-hidden />
                </div>
                <div>
                  <p className="text-sm text-[var(--success-ink)] font-medium">الصلاة القادمة</p>
                  <p className="text-xl font-bold text-[var(--text)]">{data.nextPrayer.arabicName}</p>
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
  icons: Record<string, any>;
  colors: Record<string, { color: string; bg: string }>;
  index: number;
}

function PrayerTimeRow({ prayer, icons, colors, index }: PrayerTimeRowProps) {
  const Icon = icons[prayer.name] || Sun;
  const { color, bg } = colors[prayer.name] || { color: "text-[var(--text-muted)]", bg: "bg-[color-mix(in_srgb,var(--text)_4%,transparent)]" };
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
          ? "bg-[color-mix(in_srgb,var(--success)_5%,transparent)] border border-[color-mix(in_srgb,var(--success)_30%,transparent)] shadow-[0_0_20px_rgba(124,92,255,0.15)]"
          : isCurrent
            ? "bg-[color-mix(in_srgb,var(--success-ink)_5%,transparent)] border border-[color-mix(in_srgb,var(--success-ink)_30%,transparent)]"
            : "bg-[color-mix(in_srgb,var(--text)_2%,transparent)] border border-[var(--border)] hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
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
          <span className="px-2 py-1 rounded-full bg-[var(--success-ink)] text-[var(--bg)] text-xs font-bold">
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
            isNext ? "text-[var(--success-ink)]" : isCurrent ? "text-[var(--success-ink)]" : "text-[var(--text)]"
          )}>
            {prayer.arabicName}
          </p>
          <p className="text-xs text-[var(--text-muted)] font-mono">{prayer.name}</p>
        </div>
        {isNext && (
          <p className="text-xs text-[var(--success)] mt-1">متبقي {formatTimeRemaining(prayer.timestamp)}</p>
        )}
      </div>

      {/* Time */}
      <div className="text-left">
        <p className={cn(
          "text-xl font-mono font-bold",
          isNext ? "text-[var(--success-ink)]" : isCurrent ? "text-[var(--success-ink)]" : "text-[var(--text)]"
        )}>
          {prayer.time}
        </p>
        <p className="text-xs text-[var(--text-muted)]">الساعة</p>
      </div>
    </motion.div>
  );
}