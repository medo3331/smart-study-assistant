"use client";

import { useEffect, useState } from "react";

/* ==========================================================================
   🪄 Magicly Splash — Dark Ember

   شاشة البداية المعتمدة:
   - خلفية سوداء فحمية، حرف M أحمر دموي معدني بيت رسم ضربة قلم،
     وبرق دهبي دافئ بإضاءة ناعمة.
   - كلمة «Magicly» بتتكتب حرفًا حرفًا وبعدين كل حاجة تختفي.
   - **أول فتح**: الأنيميشن الكامل (~٢.٩ ث).
   - **الفتحات التالية**: ومضة سريعة جدًا (~٠.٥ ث) — القرار بياخده
     سكريبت منع الوميض في <head> قبل أول رسم (data-splash="quick"
     من localStorage)، فمافيش فلاشة وضع غلط.
   - **مفيش انتظار للصفحة**: الـ splash ده overlay ثابت فوق المحتوى
     بـ pointer-events: none — الصفحة بترندر وتشتغل تحته عادي،
     والأنيميشن بيمشي بجدوله بـ CSS لوحده حتى لو الترطيب اتأخر،
     وبينتهي بـ visibility: hidden فمش بيحجب حاجة بعدها.

   كل الحركة CSS في globals.css تحت `.magicly-splash` — المكوّن هنا
   بيرندر العلامة بس وبينظّف الـ DOM من نفسه بعد ما الأنيميشن يخلص.
   prefers-reduced-motion بيقلّب الوضع للسريع من غير JS.
   ========================================================================== */

const WORD = "Magicly";
/* لازم يتطابق مع الاسم في سكريبت منع الوميض في app/layout.tsx. */
const SEEN_KEY = "magicly-splash-seen";
/* مدد المطابقة مع animation-duration في globals.css (splash-life). */
const FULL_MS = 2900;
const QUICK_MS = 500;

export function MagiclySplash() {
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const quick =
      document.documentElement.getAttribute("data-splash") === "quick" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    /* علّم إن المستخدم شاف الشاشة — من الفتح الجاي تبقى ومضة سريعة. */
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* وضع التصفح الخاص: الشاشة الكاملة هتتكرر — مقبول كـ graceful degradation. */
    }
    const timer = setTimeout(() => setGone(true), quick ? QUICK_MS : FULL_MS);
    return () => clearTimeout(timer);
  }, []);

  if (gone) return null;

  return (
    <div className="magicly-splash" aria-hidden="true">
      {/* نفس إحداثيات BrandGlyph و app/icon.svg حرف بحرف — شوف التنبيه هناك. */}
      <svg className="magicly-splash-mark" viewBox="0 0 56.87 45">
        <defs>
          <linearGradient id="splash-ember-red" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#b82338" />
            <stop offset="1" stopColor="#7a1220" />
          </linearGradient>
        </defs>
        <path
          className="magicly-splash-stroke"
          d="M4.15 40.8L4.15 5.8L23.67 22.55L39.47 5.6"
          pathLength={1}
          fill="none"
          stroke="url(#splash-ember-red)"
          strokeWidth="8.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          className="magicly-splash-star"
          d="M48.17 0Q48.17 8.65 56.87 8.65Q48.17 8.65 48.17 17.3Q48.17 8.65 39.47 8.65Q48.17 8.65 48.17 0Z"
          fill="#f2b84b"
        />
      </svg>
      <p className="magicly-splash-word" dir="ltr">
        {WORD.split("").map((ch, i) => (
          <span key={i} style={{ ["--i" as string]: String(i) }}>
            {ch}
          </span>
        ))}
      </p>
    </div>
  );
}
