"use client";

import Link from "next/link";
import { LayoutDashboard, Lock, Menu, Plus, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { UsageStatus, type UsageStatusData } from "./UsageStatus";

export type ChatStudyMode = "explain" | "quiz" | "summarize" | "review";

interface ChatHeaderProps {
  mode: ChatStudyMode;
  onModeChange: (mode: ChatStudyMode) => void;
  onNewChat: () => void;
  onOpenDashboard?: () => void;
  onToggleSidebar?: () => void;
  sidebarOpen?: boolean;
  usage?: UsageStatusData | null;
  credits?: number | null;
  /** 🎭 إصدار ماجيك النشط للباقة (من /api/chat/usage) — يظهر في الهيدر بدل «Magic» العام. */
  edition?: string;
  /** 🔒 الإصدار الحالي هو الأسفل (V1) والاعلى (V2.2) مقفل على الباقات المدفوعة. */
  editionLocked?: boolean;
  className?: string;
}

const MODES: Array<{ id: ChatStudyMode; label: string }> = [
  { id: "explain", label: "شرح" },
  { id: "quiz", label: "اختبار سريع" },
  { id: "summarize", label: "تلخيص" },
  { id: "review", label: "مراجعة" },
];

/** Header ثابت للشات — أزرار التنقل وأوضاع الدراسة والاستخدام في مكان واحد. */
export function ChatHeader({
  mode,
  onModeChange,
  onNewChat,
  onOpenDashboard,
  onToggleSidebar,
  sidebarOpen = false,
  usage,
  credits,
  edition = "Magic",
  editionLocked = false,
  className,
}: ChatHeaderProps) {
  return (
    <header className={cn("border-b border-[var(--border)] bg-[var(--surface-1)]", className)} dir="rtl">
      <div className="mx-auto max-w-3xl px-4 py-3 md:max-w-4xl xl:max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {onToggleSidebar && (
              <button
                type="button"
                onClick={onToggleSidebar}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                aria-label={sidebarOpen ? "إخفاء المحادثات" : "إظهار المحادثات"}
              >
                {sidebarOpen ? <X size={16} aria-hidden /> : <Menu size={16} aria-hidden />}
              </button>
            )}
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--on-accent)]" aria-hidden>
              <Sparkles size={17} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[var(--text)]">{edition}</p>
              {editionLocked ? (
                <Link
                  href="/pricing"
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--accent-ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  title="النسخة الأقوى MAG_GEMINI متاحة في باقة Pro وباقة Ultra"
                >
                  <Lock size={10} aria-hidden />
                  <span dir="ltr">MAG_GEMINI</span> لباقتي Pro وUltra — رقّي
                </Link>
              ) : (
                <p className="text-[10px] text-[var(--text-muted)]">مساعد المذاكرة بتاعك</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenDashboard && (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <LayoutDashboard size={14} aria-hidden />
                <span className="hidden sm:inline">الرئيسية</span>
              </button>
            )}
            <button
              type="button"
              onClick={onNewChat}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <Plus size={14} aria-hidden />
              محادثة جديدة
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="أوضاع الدراسة">
            {MODES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onModeChange(item.id)}
                aria-pressed={mode === item.id}
                className={cn(
                  "min-h-8 rounded-full border px-3 py-1 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                  mode === item.id
                    ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <UsageStatus usage={usage} credits={credits} creditsHref="/store" className="shrink-0" />
        </div>
      </div>
    </header>
  );
}
