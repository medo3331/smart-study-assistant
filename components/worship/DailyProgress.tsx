"use client";

import { motion } from "framer-motion";
import { GlassCard } from "@/components/ui/GlassCard";
import { Reveal } from "@/components/ui/Reveal";
import { cn } from "@/lib/cn";
import { 
  Sun, 
  Moon, 
  Sparkles, 
  CheckCircle, 
  Circle, 
  BookOpen,
  Clock,
  type LucideIcon
} from "lucide-react";
import type { DailyProgressItem } from "@/lib/islamic/types";

const ICON_MAP: Record<string, LucideIcon> = {
  Sun,
  Moon,
  Sparkles,
  BookOpen,
  CheckCircle,
  Circle,
  Clock,
};

interface DailyProgressProps {
  items: DailyProgressItem[];
  title?: string;
  subtitle?: string;
  /**
   * معالج اختياري لتسجيل إتمام عنصر بالنقر عليه. لما يوُفَّر الصف بيبقى
   * تفاعلي (زرار حقيقي) — وبدونه يفضل عرض زي ما هو.
   */
  onCompleteItem?: (item: DailyProgressItem) => void;
}

/**
 * Daily Progress Tracker
 * Lightweight overview of daily worship achievements
 */
export function DailyProgress({ 
  items, 
  title = "إنجازاتك اليوم", 
  subtitle,
  onCompleteItem,
}: DailyProgressProps) {
  const completedCount = items.filter(i => i.completed).length;
  const totalCount = items.length;
  const progress = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  return (
    <section className="space-y-4">
      <Reveal index={0}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-xl font-bold text-[var(--text)]">{title}</h2>
            {subtitle && <p className="text-sm text-[var(--text-muted)] mt-1">{subtitle}</p>}
          </div>
          <div className="text-left">
            <p className="text-lg font-mono font-bold text-[var(--success-ink)]">{completedCount} / {totalCount}</p>
            <p className="text-xs text-[var(--text-muted)]">مكتمل</p>
          </div>
        </div>
      </Reveal>

      <Reveal index={1}>
        <GlassCard className="p-4">
          <div className="h-1.5 bg-[color-mix(in_srgb,var(--text)_6%,transparent)] rounded-full overflow-hidden mb-4">
            <motion.div
              className="h-full bg-gradient-to-r from-[var(--success)] to-[var(--success-ink)] rounded-full"
              initial={{ width: 0 }}
              animate={{ width: `${progress}%` }}
              transition={{ duration: 1, ease: "easeOut" }}
            />
          </div>
        </GlassCard>
      </Reveal>

      <div className="space-y-2">
        {items.map((item, index) => {
          const Icon = ICON_MAP[item.iconName] || Circle;
          const interactive = !!onCompleteItem && !item.completed;
          return (
            <Reveal key={item.id} index={index + 2}>
              <button
                type="button"
                disabled={!interactive}
                onClick={() => onCompleteItem?.(item)}
                aria-pressed={item.completed}
                aria-label={
                  item.completed
                    ? `${item.arabicLabel} — مكتمل`
                    : `تسجيل إتمام ${item.arabicLabel}`
                }
                className={cn(
                  "flex w-full items-center gap-4 rounded-2xl p-4 text-right transition-colors",
                  item.completed 
                    ? "border border-[color-mix(in_srgb,var(--success-ink)_20%,transparent)] bg-[color-mix(in_srgb,var(--text)_2%,transparent)]" 
                    : item.current 
                      ? "border border-[color-mix(in_srgb,var(--success)_20%,transparent)] bg-[color-mix(in_srgb,var(--success)_5%,transparent)]" 
                      : "border border-[var(--border)] bg-[color-mix(in_srgb,var(--text)_2%,transparent)]",
                  interactive && "hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] cursor-pointer",
                  !interactive && "cursor-default"
                )}>
                {/* Status Indicator */}
                <div className={cn(
                  "flex-shrink-0 flex h-10 w-10 items-center justify-center rounded-xl",
                  item.completed 
                    ? "bg-[color-mix(in_srgb,var(--success-ink)_15%,transparent)] text-[var(--success-ink)]" 
                    : item.current 
                      ? "bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-[var(--success)]" 
                      : "bg-[color-mix(in_srgb,var(--text)_4%,transparent)] text-[var(--text-muted)]"
                )}>
                  {item.completed ? (
                    <CheckCircle size={20} aria-hidden />
                  ) : (
                    <Circle size={20} aria-hidden />
                  )}
                </div>

                {/* Icon */}
                <div className="flex-shrink-0 flex h-10 w-10 items-center justify-center rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]">
                  <Icon size={20} className={cn(
                    item.completed ? "text-[var(--success-ink)]" : 
                    item.current ? "text-[var(--success)]" : "text-[var(--text-muted)]"
                  )} aria-hidden />
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <p className={cn(
                    "font-medium truncate",
                    item.completed ? "text-[var(--text)]" : 
                    item.current ? "text-[var(--success-ink)]" : "text-[var(--text)]"
                  )}>
                    {item.arabicLabel}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">{item.label}</p>
                </div>

                {/* Time */}
                {item.time && (
                  <div className="flex-shrink-0 text-right">
                    <p className="text-sm font-mono font-medium text-[var(--success-ink)]">{item.time}</p>
                  </div>
                )}
              </button>
            </Reveal>
          );
        })}
      </div>
    </section>
  );
}