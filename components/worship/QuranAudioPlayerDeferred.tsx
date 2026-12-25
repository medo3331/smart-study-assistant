"use client";

import dynamic from "next/dynamic";

/* غلاف client بيعمل code-split للمشغّل الثقيل (٤١١ سطر + framer-motion)
   خارج حزمة first-load المشتركة لكل الصفحات. الـ layout سيرفر كومبوننت
   فمينفعش next/dynamic(ssr:false) فيه مباشرة — نفس نمط DeferredOverlays.
   التشغيل نفسه مش بيتأثر: المستخدم بيدوس play بعد الترطيب، والمكوّن
   بيتركّب في نفس مكانه جوّه QuranAudioProvider (بيقرا الكونتكست). */
const QuranAudioPlayer = dynamic(
  () => import("@/components/worship/QuranAudioPlayer").then((m) => m.QuranAudioPlayer),
  { ssr: false, loading: () => null }
);

export function QuranAudioPlayerDeferred() {
  return <QuranAudioPlayer />;
}
