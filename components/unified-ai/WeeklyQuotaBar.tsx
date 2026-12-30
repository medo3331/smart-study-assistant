"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Flame, Gauge, Sparkles } from "lucide-react";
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
  /** 🏷️ اسم ماجيك التجاري حسب الباقة (MAG_GPT / MAG_GEMINI) — الوحيد الظاهر للمستخدم. */
  editionBrand?: string | null;
  /** موديل الإصدار الأساسي (للاختيار الداخلي فقط — لا يُعرض أبدًا). */
  editionModelId?: string | null;
}

export type WeeklyQuotaLevel = "normal" | "warning" | "critical" | "exhausted";

/** تصنيف مستوى الاستهلاك — نقي وقابل للاختبار. */
export function weeklyQuotaLevel(percentUsed: number): WeeklyQuotaLevel {
  if (percentUsed >= 100) return "exhausted";
  if (percentUsed >= 80) return "critical";
  if (percentUsed >= 50) return "warning";
  return "normal";
}

/**
 * يختار صف الموديل الذي يمثّل المستخدم في الشريط الواحد:
 * موديل إصدار الباقة أولاً (editionModelId)، وإلا الأقرب للاستنفاد.
 * أسماء الموديلات الخام لا تخرج للواجهة أبدًا — الاسم الظاهر هو brand الإصدار.
 */
export function pickHeadlineModel(
  models: WeeklyQuotaModelStatus[],
  editionModelId?: string | null,
): WeeklyQuotaModelStatus | null {
  if (models.length === 0) return null;
  if (editionModelId) {
    const byEdition = models.find((m) => m.modelId === editionModelId);
    if (byEdition) return byEdition;
  }
  return models.reduce((worst, m) => (m.percentUsed > worst.percentUsed ? m : worst), models[0]);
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
 * شريط استهلاك الكوتا الأسبوعية في واجهة الشات — مبسّط للمستخدم:
 * يظهر اسم ماجيك التجاري حسب الباقة (MAG_GPT / MAG_GEMINI) ونسبة الاستهلاك
 * والمتبقي بالطلبات فقط. أسماء الموديلات الفعلية والوحدات الداخلية لا تظهر أبداً.
 * - يجلب الحالة من /api/me/weekly-quota ويتحدث كل ٦٠ ثانية وبعد كل رد.
 * - عند degraded/غير مسجّل ⇒ يختفي تمامًا (لا إنذارات كاذبة للضيوف).
 */
export function WeeklyQuotaBar({ className }: WeeklyQuotaBarProps) {
  const [status, setStatus] = useState<WeeklyQuotaStatusData | null>(null);
  const [loaded, setLoaded] = useState(false);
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

  const headline = pickHeadlineModel(status.models, status.editionModelId);
  if (!headline) return null;

  const level = weeklyQuotaLevel(headline.percentUsed);
  const styles = LEVEL_STYLES[level];
  const countdown = formatResetCountdown(status.resetAt);
  const exhausted = level === "exhausted";
  const brand = status.editionBrand?.trim() ? status.editionBrand : "MAG_GPT";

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
            aria-label={`نسبة استهلاك الكوتا الأسبوعية لموديل ${brand}`}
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
            موديلك:{" "}
            <span dir="ltr" className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 font-bold text-[var(--text)]">
              {brand}
            </span>
          </span>
          <span>
            متبقي لك <b className="text-[var(--text)]">{formatCount(headline.remainingRequests)}</b> طلب هذا الأسبوع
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
        </div>

        {exhausted && (
          <p className="mt-2 text-[11px] font-semibold text-[var(--danger-ink)]">
            وصلت لحد الكوتا المجانية — الشات هينتقل تلقائيًا لبديل مجاني لو متاح، أو استنى التجديد الأسبوعي.
          </p>
        )}
      </div>
    </section>
  );
}

/** يُستدعى من UnifiedChat بعد كل رد ناجح/فاشل بالكوتا لتحديث الشريط فورًا. */
export function refreshWeeklyQuotaBar(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("magicly:weekly-quota-refresh"));
  }
}
