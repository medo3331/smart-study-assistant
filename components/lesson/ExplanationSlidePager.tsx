"use client";

/**
 * ExplanationSlidePager — عرض الشرح النصي **سلايد سلايد** بدل نص عمودي متصل.
 *
 * التقسيم نفسه من هيكل الشرح الموجود (أقسام cited أو عناوين ## في markdown)
 * — من غير أي توليد AI جديد ولا تكلفة: نفس المحتوى، بس بيتنقل صفحة صفحة.
 * التنقل حر (سابق/تالي + نقاط) واللوحة المفاتيح شغالة (أسهم).
 */

import { useState, type ReactNode } from "react";

export function ExplanationSlidePager({
  slides,
  ariaLabel = "شرح الدرس — سلايد سلايد",
}: {
  slides: ReactNode[];
  ariaLabel?: string;
}) {
  // المحتوى اتغيّر (وضع تاني/إعادة توليد) ⇒ clamp وقت العرض بدل state effect.
  const [rawIndex, setIndex] = useState(0);
  const total = slides.length;
  const index = Math.min(Math.max(0, rawIndex), Math.max(0, total - 1));

  if (total === 0) return null;

  if (total === 1) return <>{slides[0]}</>;

  return (
    <div dir="rtl" role="group" aria-label={ariaLabel} className="space-y-3">
      <div className="rounded-[var(--r-sm)]" aria-live="polite">
        {slides[index]}
      </div>

      <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-rule">
        <button
          type="button"
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          disabled={index === 0}
          className="btn btn-quiet text-[11px] px-3 py-1.5 disabled:opacity-40"
          aria-label="السلايد السابق"
        >
          → السابق
        </button>

        <div className="flex items-center gap-1.5" aria-hidden>
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              onClick={() => setIndex(i)}
              className={`h-1.5 rounded-full transition-all ${
                i === index ? "w-5 bg-ink" : "w-1.5 bg-rule hover:bg-ink-soft"
              }`}
            />
          ))}
        </div>

        <span className="text-[11px] tabular-nums text-ink-soft" aria-label={`سلايد ${index + 1} من ${total}`}>
          {index + 1} / {total}
        </span>

        <button
          type="button"
          onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}
          disabled={index === total - 1}
          className="btn btn-quiet text-[11px] px-3 py-1.5 disabled:opacity-40"
          aria-label="السلايد التالي"
        >
          التالي ←
        </button>
      </div>
    </div>
  );
}
