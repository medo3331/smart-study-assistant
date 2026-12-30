"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Flame, Gauge, Sparkles } from "lucide-react";
import { cn } from "@/lib/cn";

export interface WeeklyQuotaModelStatus {
  modelId: string;
  usedUnits: number;
  usedRequests: number;
  remainingUnits: number;
  remainingRequests: number;
  weeklyUnitsLimit: number;
  weeklyRequestsLimit: number;
  percentUsed: number;
}

export interface WeeklyQuotaStatusData {
  weekStart: string;
  resetAt: string;
  models: WeeklyQuotaModelStatus[];
  headlineModelId: string | null;
  degraded: boolean;
}

export type WeeklyQuotaLevel = "normal" | "warning" | "critical" | "exhausted";

/** تصنيف مستوى الاستهلاك — نقي وقابل للاختبار. */
export function weeklyQuotaLevel(percentUsed: number): WeeklyQuotaLevel {
  if (percentUsed >= 100) return "exhausted";
  if (percentUsed >= 80) return "critical";
  if (percentUsed >= 50) return "warning";
  return "normal";
}

/** اسم قصير مقروء للموديل في الواجهة. */
export function shortModelName(modelId: string): string {
  return modelId
    .replace(/^openai\//, "")
    .replace(/^nvidia\//, "")
    .replace(/:free$/, "")
    .replace(/-reasoning$/, "");
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat("ar-EG", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function formatCount(value: number): string {
  return value.toLocaleString("ar-EG");
}

/** عدّاد تنازلي للتجديد: «بعد ٣ أيام و٥ س» — يُحدَّث كل دقيقة. */
export function formatResetCountdown(resetAtIso: string, now = Date.now()): string | null {
  const reset = new Date(resetAtIso).getTime();
  if (Number.isNaN(reset)) return null;
  const diffMs = reset - now;
  if (diffMs <= 0) return "بيتجدد دلوقتي";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `بعد ${days} ${days === 1 ? "يوم" : "أيام"}${hours > 0 ? ` و${hours} س` : ""}`;
  if (hours > 0) return `بعد ${hours} س${minutes > 0 ? ` و${minutes} د` : ""}`;
  return `بعد ${minutes} د`;
}

const LEVEL_STYLES: Record<WeeklyQuotaLevel, { bar: string; text: string; label: string }> = {
  normal: {
    bar: "linear-gradient(90deg,var(--accent),#34d399)",
    text: "text-[var(--text-muted)]",
    label: "الكوتا الأسبوعية المجانية",
  },
  warning: {
    bar: "linear-gradient(90deg,#f59e0b,#fbbf24)",
    text: "text-[var(--warning-ink)]",
    label: "استهلكت نص الكوتا الأسبوعية",
  },
  critical: {
    bar: "linear-gradient(90deg,#f97316,#fb923c)",
    text: "text-[var(--danger-ink)]",
    label: "الكوتا قربت تخلص",
  },
  exhausted: {
    bar: "repeating-linear-gradient(45deg,var(--danger),var(--danger) 8px,#b91c1c 8px,#b91c1c 16px)",
    text: "text-[var(--danger-ink)]",
    label: "الكوتا الأسبوعية خلصت",
  },
};

interface WeeklyQuotaBarProps {
  compact?: boolean;
  className?: string;
}

/**
 * شريط استهلاك الكوتا الأسبوعية (الموديلات المجانية) في واجهة الشات.
 * - يجلب الحالة من /api/me/weekly-quota ويتحدث كل ٦٠ ثانية وبعد كل رد
 *   (حدث `magicly:weekly-quota-refresh` من UnifiedChat).
 * - الشريط الرئيسي = الموديل الأقرب للاستنفاد؛ التفاصيل لكل موديل قابلة للتوسيع.
 * - عند degraded/غير مسجّل ⇒ يختفي تمامًا (لا إنذارات كاذبة للضيوف).
 */
export function WeeklyQuotaBar({ compact = false, className }: WeeklyQuotaBarProps) {
  const [status, setStatus] = useState<WeeklyQuotaStatusData | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [, setTick] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/me/weekly-quota", { cache: "no-store" });
      if (!res.ok) { setStatus(null); return; }
      const d = (await res.json().catch(() => null)) as WeeklyQuotaStatusData | null;
      setStatus(d && !d.degraded && d.models.length > 0 ? d : null);
    } catch {
      setStatus(null);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount; setState happens after await
    void refresh();
    const onRefresh = () => void refresh();
    window.addEventListener("magicly:weekly-quota-refresh", onRefresh);
    const poll = window.setInterval(onRefresh, 60_000);
    const countdown = window.setInterval(() => setTick((t) => t + 1), 60_000);
    return () => {
      window.removeEventListener("magicly:weekly-quota-refresh", onRefresh);
      window.clearInterval(poll);
      window.clearInterval(countdown);
    };
  }, [refresh]);

  if (!loaded) {
    return (
      <div dir="rtl" aria-hidden className={cn("h-14 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]", className)} />
    );
  }
  if (!status) return null;

  const headline =
    status.models.find((m) => m.modelId === status.headlineModelId) ?? status.models[0];
  if (!headline) return null;

  const level = weeklyQuotaLevel(headline.percentUsed);
  const styles = LEVEL_STYLES[level];
  const countdown = formatResetCountdown(status.resetAt);
  const exhausted = level === "exhausted";

  return (
    <section
      dir="rtl"
      aria-label="استهلاك الكوتا الأسبوعية المجانية"
      className={cn(
        "overflow-hidden rounded-2xl border bg-[var(--surface-1)] shadow-sm transition-colors",
        exhausted ? "border-[var(--danger)]" : "border-[var(--border)]",
        level === "critical" && "animate-pulse border-[var(--warning)]",
        className,
      )}
    >
      <div className="px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className={cn("inline-flex items-center gap-1.5 text-xs font-bold", styles.text)}>
            {level === "critical" || exhausted ? <Flame size={14} aria-hidden /> : <Gauge size={14} aria-hidden />}
            {styles.label}
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            {countdown && <>⏱ الكوتا بتتجدد {countdown} (الإثنين)</>}
          </span>
        </div>

        <div className="mt-2 flex items-center gap-3">
          <div
            className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--border)]"
            role="progressbar"
            aria-label={`نسبة استهلاك الكوتا الأسبوعية للموديل ${shortModelName(headline.modelId)}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(headline.percentUsed)}
          >
            <div
              className="h-full rounded-full transition-[width] duration-700 ease-out"
              style={{ width: `${Math.min(100, Math.max(headline.percentUsed, headline.percentUsed > 0 ? 2 : 0))}%`, background: styles.bar }}
            />
          </div>
          <span className={cn("shrink-0 text-xs font-black tabular-nums", styles.text)} dir="ltr">
            {Math.round(headline.percentUsed)}%
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
          <span>
            متبقي <b className="text-[var(--text)]">{formatCount(headline.remainingRequests)}</b> طلب
            {compact ? "" : <> · <b className="text-[var(--text)]">{formatCompact(headline.remainingUnits)}</b> وحدة</>}
          </span>
          <span dir="ltr" className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 font-semibold">
            {shortModelName(headline.modelId)}
          </span>
          {(level === "critical" || exhausted) && (
            <Link
              href="/store"
              className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-1 font-bold text-[var(--on-accent)] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <Sparkles size={12} aria-hidden />
              اشحن كريدت / رقّي باقتك
            </Link>
          )}
          {status.models.length > 1 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="ms-auto inline-flex items-center gap-1 font-semibold text-[var(--accent-ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              تفاصيل كل موديل
              <ChevronDown size={13} aria-hidden className={cn("transition-transform", expanded && "rotate-180")} />
            </button>
          )}
        </div>

        {exhausted && (
          <p className="mt-2 text-[11px] font-semibold text-[var(--danger-ink)]">
            وصلت لحد الكوتا المجانية للموديل ده — الشات هينتقل تلقائيًا لموديل مجاني غيره لو متاح، أو استنى التجديد الأسبوعي.
          </p>
        )}
      </div>

      {expanded && status.models.length > 1 && (
        <ul className="space-y-2 border-t border-[var(--border)] bg-[var(--surface-2)] px-4 py-3">
          {status.models.map((m) => {
            const mLevel = weeklyQuotaLevel(m.percentUsed);
            return (
              <li key={m.modelId} className="flex items-center gap-2 text-[11px]">
                <span dir="ltr" className="w-36 shrink-0 truncate font-semibold text-[var(--text)]" title={m.modelId}>
                  {shortModelName(m.modelId)}
                </span>
                <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--border)]" aria-hidden>
                  <span
                    className="block h-full rounded-full transition-[width] duration-500"
                    style={{ width: `${Math.min(100, m.percentUsed)}%`, background: LEVEL_STYLES[mLevel].bar }}
                  />
                </span>
                <span className="shrink-0 text-[var(--text-muted)]">
                  {formatCount(m.remainingRequests)}/{formatCount(m.weeklyRequestsLimit)} طلب
                </span>
                <span className="w-10 shrink-0 text-left font-bold tabular-nums" dir="ltr">
                  {Math.round(m.percentUsed)}%
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** يُستدعى من UnifiedChat بعد كل رد ناجح/فاشل بالكوتا لتحديث الشريط فورًا. */
export function refreshWeeklyQuotaBar(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("magicly:weekly-quota-refresh"));
  }
}
