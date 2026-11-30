"use client";

import React from "react";
import { useLessonStudio } from "./LessonStudioProvider";

/* ==========================================================================
   DockPanel — اللوحة المقسومة المشتركة (بديل FloatingWindow — إلغاء التراكب):
   • Desktop (lg+): لوحة داخل سيل الصفحة نفسه — منطقة المحتوى بتنقسم 60/40
     والمحتوى مايتغطيش، و«ملء الشاشة» بقلبها 100% (المحتوى مخفي مؤقتًا بـ CSS
     hidden فبيفضل mounted). مفيش أي fixed overlay فوق منطقة المحتوى.
   • Mobile (< lg): **ملء الشاشة** (جولة إعادة التصميم — النوتة والمساعد مش
     نافذة صغيرة) — نفس اللوحة بتفوز على الشاشة كلها.
   • لوحة واحدة مفتوحة في نفس الوقت (tutor | notebook | tools) — في الـ provider.
   ========================================================================== */

export type DockId = "tutor" | "notebook" | "tools";

export default function DockPanel({
  id,
  title,
  icon,
  open,
  onClose,
  headerExtra,
  children,
  ariaLabel,
}: {
  id: DockId;
  title: string;
  icon?: string;
  /** مفتوحة من الـ provider (dockId === id). */
  open: boolean;
  /** الإغلاق (✕ / ضغطة تانية على زر الهيدر). */
  onClose: () => void;
  /** أزرار إضافية في الهيدر (قبل ملء الشاشة والإغلاق) — زي ↩️ تراجع للنوتة. */
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  ariaLabel?: string;
}) {
  const { dockFull, setDockFull } = useLessonStudio();

  if (!open) return null;

  return (
    <aside
      data-dock={id}
      dir="rtl"
      role="complementary"
      aria-label={ariaLabel ?? title}
      className={[
        // الموبايل: ملء الشاشة (جولة إعادة التصميم — مش نافذة صغيرة).
        "fixed inset-0 z-[65] flex h-[100dvh] flex-col bg-[var(--card-primary)]",
        // الديسكتوب: لوحة في السيل — منطقة المحتوى بتتقلص 60/40 (أو ملء الشاشة).
        "lg:static lg:z-auto lg:rounded-2xl lg:border lg:shadow-[0_8px_40px_var(--shadow)]",
        dockFull ? "lg:w-full" : "lg:w-[40%] lg:min-w-[360px]",
        "lg:shrink-0 lg:overflow-hidden lg:transition-[width] lg:duration-300 lg:ease-in-out",
      ].join(" ")}
    >
      {/* ─── الهيدر: الاسم + الأزرار (ملء الشاشة / إغلاق) ─── */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--card-secondary)] shrink-0">
        <span className="text-[12.5px] font-bold text-ink flex items-center gap-1.5 min-w-0">
          {icon && <span aria-hidden>{icon}</span>}
          <span className="truncate">{title}</span>
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {headerExtra}
          {/* ملء الشاشة — ديسكتوب بس (الموبايل sheet أصلًا قريب من الكامل) */}
          <button
            type="button"
            onClick={() => setDockFull(!dockFull)}
            aria-pressed={dockFull}
            className="hidden lg:inline-flex btn btn-quiet text-[11px] px-2.5 py-1.5"
            aria-label={dockFull ? `استعادة التقسيم — ${title}` : `ملء الشاشة — ${title}`}
            title={dockFull ? "استعادة التقسيم 60/40" : "ملء الشاشة"}
          >
            {dockFull ? "⧉" : "⤢"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-quiet text-[11px] px-2.5 py-1.5"
            aria-label={`إغلاق ${title}`}
          >
            ✕
          </button>
        </div>
      </div>

      {/* ─── الجسم — ارتفاعه كامل منطقة المحتوى (مكان الكتابة ظاهر دايمًا) ─── */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">{children}</div>
    </aside>
  );
}
