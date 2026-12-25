"use client";

import Link from "next/link";
import { cn } from "@/lib/cn";

export interface UsageStatusData {
  remaining: number;
  limit: number;
  resetAt?: string | null;
  windowHours?: number | null;
}

export type UsageStatusLevel = "normal" | "low" | "critical" | "unavailable";

export interface UsageStatusCalculation {
  hasQuota: boolean;
  remaining: number;
  limit: number;
  usedPercent: number;
  ratio: number;
  status: UsageStatusLevel;
}

/** حساب عرض فقط — مفيش هنا أي منطق للخصم أو تغيير الكوتا. */
export function calculateUsageStatus(usage?: UsageStatusData | null): UsageStatusCalculation {
  const remaining = usage?.remaining;
  const limit = usage?.limit;
  const hasQuota =
    typeof remaining === "number" &&
    typeof limit === "number" &&
    Number.isFinite(remaining) &&
    Number.isFinite(limit) &&
    limit > 0 &&
    remaining >= 0;
  const safeRemaining = hasQuota ? remaining : 0;
  const safeLimit = hasQuota ? limit : 1;
  const ratio = hasQuota ? safeRemaining / safeLimit : 1;
  const usedPercent = hasQuota ? Math.max(0, Math.min(100, (1 - ratio) * 100)) : 0;
  const status: UsageStatusLevel = !hasQuota
    ? "unavailable"
    : safeRemaining === 0
      ? "critical"
      : ratio <= 0.2
        ? "low"
        : "normal";

  return { hasQuota, remaining: safeRemaining, limit: safeLimit, usedPercent, ratio, status };
}

interface UsageStatusProps {
  usage?: UsageStatusData | null;
  credits?: number | null;
  creditsToday?: number | null;
  creditsHref?: string;
  compact?: boolean;
  className?: string;
}

function resetLabel(resetAt?: string | null): string | null {
  if (!resetAt) return null;
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return date.toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" });
  } catch {
    return null;
  }
}

/**
 * عرض موحّد للرصيد والكوتا — بيانات فقط، من غير أي حساب أو تغيير في الخصم.
 * الرسائل والكريدت منفصلين intentionally عشان الطالب ميخلطش بينهم.
 */
export function UsageStatus({ usage, credits, creditsToday, creditsHref, compact = false, className }: UsageStatusProps) {
  const { hasQuota, remaining, limit, usedPercent, status } = calculateUsageStatus(usage);
  const reset = resetLabel(usage?.resetAt);
  const barColor = status === "critical" ? "var(--danger)" : status === "low" ? "var(--warning)" : "var(--accent)";

  const creditContent = (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" dir="ltr">
      <span aria-hidden>⚡</span>
      <span>{typeof credits === "number" ? credits.toLocaleString("ar-EG") : "—"}</span>
      {!compact && <span className="text-[var(--text-muted)]">كريدت</span>}
    </span>
  );

  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs", className)} dir="rtl">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 whitespace-nowrap" dir="ltr">
            <span aria-hidden>💬</span>
            <span>
              {hasQuota ? `${remaining.toLocaleString("ar-EG")}/${limit.toLocaleString("ar-EG")}` : "—"}
            </span>
          </span>
          {!compact && <span className="text-[var(--text-muted)]">رسالة</span>}
        </div>
        {hasQuota && !compact && (
          <div
            className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-[var(--border)]"
            role="progressbar"
            aria-label="نسبة استهلاك رسائل الشات"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(usedPercent)}
          >
            <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${usedPercent}%`, background: barColor }} />
          </div>
        )}
      </div>

      {creditsHref ? (
        <Link href={creditsHref} className="rounded-md text-[var(--accent-ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
          {creditContent}
        </Link>
      ) : (
        creditContent
      )}

      {!compact && typeof creditsToday === "number" && (
        <span className="whitespace-nowrap text-[10px] text-[var(--text-muted)]">
          📊 النهارده {creditsToday.toLocaleString("ar-EG")}
        </span>
      )}

      {reset && hasQuota && !compact && (
        <span className="whitespace-nowrap text-[10px] text-[var(--text-muted)]">
          ⏱ {status === "critical" ? "خلصت النافذة" : `يتجدد ${reset}`}
        </span>
      )}
      {status === "unavailable" && !compact && (
        <span className="text-[10px] text-[var(--text-muted)]">الرصيد غير متاح دلوقتي</span>
      )}
      {(status === "critical" || status === "low") && !compact && (
        <span className={cn("text-[10px] font-bold", status === "critical" ? "text-[var(--danger-ink)]" : "text-[var(--warning-ink)]")}>
          {status === "critical" ? "النافذة خلصت" : "الرصيد قرب يخلص"}
        </span>
      )}
    </div>
  );
}
