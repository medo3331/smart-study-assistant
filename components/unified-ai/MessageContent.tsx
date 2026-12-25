"use client";

import { useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronUp, Copy } from "lucide-react";
import { cn } from "@/lib/cn";
import { ExplanationView } from "./ExplanationView";

interface MessageContentProps {
  content: string;
  children?: ReactNode;
  className?: string;
  /** إخفاء الردود الطويلة خلف «اعرض التفصيل» — الافتراضي true. */
  collapsible?: boolean;
}

const COLLAPSE_AFTER = 1200;

/** تنسيق موحّد لنص رد المساعد، مع نسخ واختيار إخفاء التفصيل للردود الطويلة. */
export function MessageContent({ content, children, className, collapsible = true }: MessageContentProps) {
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const canCollapse = collapsible && content.length > COLLAPSE_AFTER;
  const collapsed = canCollapse && !expanded;
  const showCopy = content.trim().length > 120;

  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(content);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
  };

  return (
    <div className={cn("min-w-0 space-y-3", className)} dir="rtl" data-testid="message-content">
      <div className={cn("relative", collapsed && "max-h-72 overflow-hidden")}>
        <ExplanationView content={content} />
        {collapsed && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[var(--surface-1)] to-transparent" aria-hidden />
        )}
      </div>

      {(showCopy || canCollapse) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2">
          {showCopy && (
            <button
              type="button"
              onClick={() => void copy()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              aria-label="نسخ نص الرد"
            >
              {copyState === "copied" ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              {copyState === "copied" ? "اتنسخ" : copyState === "error" ? "تعذر النسخ" : "نسخ"}
            </button>
          )}
          {canCollapse && (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-[var(--accent-ink)] transition hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
              {expanded ? "إخفاء التفصيل" : "اعرض التفصيل"}
            </button>
          )}
          {copyState === "copied" && <span className="sr-only" aria-live="polite">تم نسخ الرد</span>}
        </div>
      )}

      {children && <div className="min-w-0 space-y-3">{children}</div>}
    </div>
  );
}
