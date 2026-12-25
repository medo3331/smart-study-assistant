"use client";

import { useEffect, useState } from "react";

/* ==========================================================================
   WelcomeTour — أول تجربة موجهة (جولة Lesson Experience Redesign):
   بطاقة ترحيب واحدة قابلة للإغلاق فوق منطقة الفهم — أول دخول لصفحة درس فقط
   (علم `lesson-tour-done` في localStorage — مرة واحدة لكل المتصفح).
   مش tutorial متعدد الشاشات — بطاقة واحدة وبتختفي للأبد بعد الإغلاق.
   ========================================================================== */

const TOUR_DONE_KEY = "lesson-tour-done";

const TOUR_POINTS = [
  { icon: "📖", label: "افهم الدرس", hint: "جزء جزء، وعلّم «فهمت الجزء ده» مع كل جزء" },
  { icon: "✨", label: "اسأل Magic", hint: "أي حاجة مش فاهمها — اسأل وسيباه يشرح" },
  { icon: "📝", label: "احفظ المهم", hint: "ضيف أي جزء على نوتتك بضغطة" },
  { icon: "🧪", label: "راجع فهمك", hint: "كروت مراجعة واختبار قصير في الآخر" },
] as const;

export default function WelcomeTour() {
  const [visible, setVisible] = useState(false);

  // أول دخول لصفحة درس فقط — العلم مرة واحدة لكل المتصفح.
  // (localStorage مش متاح في lazy init للـ SSR — القراءة في effect كما هي.)
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- مزامنة مع localStorage (نفس نمط navCollapsed)
      if (localStorage.getItem(TOUR_DONE_KEY) !== "1") setVisible(true);
    } catch {
      /* تجاهل */
    }
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(TOUR_DONE_KEY, "1");
    } catch {
      /* تجاهل */
    }
  };

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-label="ترحيب بمساحة المذاكرة"
      className="rounded-[var(--r-sm)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-4 sm:p-5 space-y-3"
      dir="rtl"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[14px] font-bold text-ink leading-relaxed">
          أهلاً بيك في مساحة مذاكرتك ⚡ — Magic هيساعدك خطوة بخطوة
        </p>
        <button
          onClick={dismiss}
          aria-label="إغلاق الترحيب"
          className="btn btn-quiet text-[11px] px-2.5 py-1.5 shrink-0 min-h-[40px] min-w-[40px]"
        >
          ✕
        </button>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {TOUR_POINTS.map((point) => (
          <li key={point.label} className="flex items-start gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3 py-2.5">
            <span aria-hidden className="shrink-0">{point.icon}</span>
            <span className="min-w-0">
              <span className="block text-[12px] font-bold text-ink">{point.label}</span>
              <span className="block text-[11px] text-ink-soft leading-relaxed">{point.hint}</span>
            </span>
          </li>
        ))}
      </ul>
      <button onClick={dismiss} className="btn btn-marker text-xs px-4 py-2.5 min-h-[40px]">
        يلا نبدأ
      </button>
    </div>
  );
}
