"use client";

import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/Button";
import { IconBadge } from "@/components/ui/IconBadge";
import { ProgressRing } from "@/components/ui/ProgressRing";
import { Reveal } from "@/components/ui/Reveal";
import { BookOpen, Play, CheckCircle } from "lucide-react";

interface QuranWirdCardProps {
  surahName: string;
  arabicSurahName: string;
  currentAyah: number;
  targetAyah: number;
  totalAyahs: number;
  progress: number;
  juzNumber: number;
  /** موضع القراءة الحالي بنص مقروء (من مزامنة موضع القرآن — مرحلة العبادات ١). */
  readingPosition?: string;
  onContinue: () => void;
  index: number;
}

/**
 * Quran Daily Wird Card
 * Shows current surah, ayah range, daily target, and progress
 */
export function QuranWirdCard({
  surahName,
  arabicSurahName,
  currentAyah,
  targetAyah,
  totalAyahs,
  progress,
  juzNumber,
  readingPosition,
  onContinue,
  index,
}: QuranWirdCardProps) {
  const startAyah = Math.max(1, currentAyah - (currentAyah - 1) % 10 + 1);
  const endAyah = Math.min(totalAyahs, startAyah + 9);

  return (
    <Reveal index={index}>
      <GlassCard glow className="p-6 relative overflow-hidden">
        {/* Subtle background pattern */}
        <div className="absolute inset-0 bg-gradient-to-br from-[color-mix(in_srgb,var(--success)_5%,transparent)] via-transparent to-[color-mix(in_srgb,var(--success-ink)_5%,transparent)]" aria-hidden />
        
        <div className="relative z-10">
          {/* Header */}
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <IconBadge icon={BookOpen} color="text-[var(--success-ink)]" bg="bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)]" size={44} />
              <div>
                <p className="text-sm text-[var(--text-muted)]">ورد القرآن اليومي</p>
                <p className="text-xl font-bold text-[var(--text)]">{arabicSurahName}</p>
              </div>
            </div>
            <div className="text-left">
              <p className="text-xs text-[var(--text-muted)]">جزء {juzNumber}</p>
              <p className="text-xs text-[var(--success)] font-medium">{surahName}</p>
            </div>
          </div>
          {readingPosition && (
            <p className="mb-3 text-xs text-[var(--muted)]">{readingPosition}</p>
          )}

          {/* Ayah Range */}
          <div className="mb-4 p-4 rounded-2xl bg-[color-mix(in_srgb,var(--text)_2%,transparent)] border border-[var(--border)]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] text-[var(--success-ink)] font-mono text-xl font-bold">
                  {startAyah}
                </div>
                <div className="text-center">
                  <div className="w-px h-8 bg-[color-mix(in_srgb,var(--text)_10%,transparent)] mx-auto" />
                </div>
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] text-[var(--success-ink)] font-mono text-xl font-bold">
                  {endAyah}
                </div>
              </div>
              <div className="text-center">
                <p className="text-xs text-[var(--text-muted)]">نطاق الآيات</p>
                <p className="text-lg font-bold text-[var(--text)] font-mono">{startAyah} - {endAyah}</p>
              </div>
            </div>
          </div>

          {/* Progress Section */}
          <div className="flex items-center gap-6 mb-4">
            <div className="relative flex-shrink-0">
              <ProgressRing
                pct={progress}
                size={100}
                stroke={10}
                color="var(--success)"
                centerLabel={`${currentAyah}/${targetAyah}`}
                className="flex-shrink-0"
              />
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <IconBadge icon={BookOpen} color="text-[var(--success-ink)]" bg="bg-[color-mix(in_srgb,var(--success-ink)_10%,transparent)]" size={40} />
              </div>
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-[var(--text-muted)]">الهدف اليومي</span>
                <span className="font-mono font-bold text-[var(--text)]">{Math.round(progress)}%</span>
              </div>
              <div className="h-2 bg-[color-mix(in_srgb,var(--text)_6%,transparent)] rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[var(--success-ink)] to-[var(--success)] rounded-full transition-all duration-500"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                {currentAyah} / {targetAyah} آيات
                {progress >= 100 && <span className="ml-2 text-[var(--success-ink)] font-medium">✓ تم الهدف اليومي</span>}
              </p>
            </div>
          </div>

          {/* Stats Row */}
          <div className="flex items-center justify-between text-sm text-[var(--text-muted)] mb-4">
            <div className="flex items-center gap-1">
              <CheckCircle size={14} className="text-[var(--success-ink)]" aria-hidden />
              <span>{currentAyah} آيات مقروءة</span>
            </div>
            <div className="flex items-center gap-1">
              <BookOpen size={14} aria-hidden />
              <span>{totalAyahs} إجمالي السورة</span>
            </div>
          </div>

          {/* CTA Button */}
          <Button
            variant="primary"
            icon={Play}
            iconPosition="start"
            onClick={onContinue}
            className="w-full"
          >
            متابعة القراءة
          </Button>
        </div>
      </GlassCard>
    </Reveal>
  );
}