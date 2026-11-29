"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTutorAsk } from "../LessonStudioProvider";

/* ==========================================================================
   AskSelection — «اسأل عن ده» (تحديد أي نص في الشرح/الملخص):
   مراقبة تحديد النص جوّه الحاوية ⇒ زر عائم «اسأل عن ده» قرب التحديد ⇒
   الضغطة بتبعت النص للـ Tutor كسياق (tutorContext — نفس القناة الموجودة)
   وبيفتح تاب الـ Tutor — **بدون أي تعديل سيرفر**.
   ========================================================================== */

/** أقل طول نص محدد يفتح الزر — تحديدات عرضية (ضغطات مزدوجة) مش بتفتحه. */
const MIN_SELECTION_CHARS = 8;

export default function AskSelection({ children }: { children: React.ReactNode }) {
  const { askTutorAbout } = useTutorAsk();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [popup, setPopup] = useState<{ top: number; left: number; text: string } | null>(null);

  const hide = useCallback(() => setPopup(null), []);

  const handleUp = useCallback(() => {
    // مهلة صغيرة — الـ selection بيتظبط بعد الـ mouseup.
    setTimeout(() => {
      const selection = window.getSelection?.();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        setPopup(null);
        return;
      }
      const text = selection.toString().trim();
      if (text.length < MIN_SELECTION_CHARS) {
        setPopup(null);
        return;
      }
      const container = containerRef.current;
      if (!container || !container.contains(selection.anchorNode)) {
        setPopup(null);
        return;
      }
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setPopup(null);
        return;
      }
      setPopup({
        // الزر فوق آخر سطر محدد — داخل حدود الحاوية.
        top: Math.max(0, rect.top - containerRect.top - 38),
        left: Math.max(8, rect.left - containerRect.left + rect.width / 2 - 44),
        text,
      });
    }, 10);
  }, []);

  // إخفاء الزر مع الـ scroll أو تحديد فاضي.
  useEffect(() => {
    if (!popup) return;
    const onScroll = () => setPopup(null);
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true } as EventListenerOptions);
  }, [popup]);

  return (
    <div ref={containerRef} className="relative" onMouseUp={handleUp} onTouchEnd={handleUp}>
      {children}
      {popup && (
        <button
          type="button"
          onMouseDown={(e) => {
            // قبل ما الـ selection يقع — نفس سلوك قوائم المتصفح.
            e.preventDefault();
            askTutorAbout(popup.text);
            window.getSelection?.()?.removeAllRanges();
            hide();
          }}
          className="absolute z-40 -translate-x-1/2 rounded-full bg-ink text-paper-2 text-[10.5px] font-bold px-3 py-1.5 shadow-[0_6px_18px_rgba(0,0,0,0.25)] hover:opacity-90 transition"
          style={{ top: popup.top, left: popup.left }}
        >
          ✨ اسأل عن ده
        </button>
      )}
    </div>
  );
}
