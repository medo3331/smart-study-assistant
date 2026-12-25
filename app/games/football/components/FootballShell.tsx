"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { NavRail } from "@/app/dashboard/components/NavRail";
import { THEME_STYLES } from "@/app/dashboard/components/theme-helpers";

/**
 * قشرة عالم كرة القدم — زي PageShell (نفس الـ NavRail ونفس الحشو عشان
 * ميدخلش تحت الشريط الجانبي) لكن بهوية "Magic Football Night" الداكنة:
 * ملعب ليلي بدل الورق. الصفحات بتستخدمها بدل PageShell بالظبط.
 */
export function FootballShell({
  eyebrow,
  title,
  lede,
  action,
  children,
}: {
  eyebrow: string;
  title: string;
  lede?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const router = useRouter();

  return (
    <div
      className="min-h-screen p-4 sm:p-6 md:p-10 lg:pe-[16.5rem] xl:pe-[18.5rem] font-sans pb-24"
      dir="rtl"
    >
      <NavRail themeStyles={THEME_STYLES.amber} />

      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold tracking-widest fb-gold mb-2 uppercase">{eyebrow}</p>
            <h1 className="text-3xl sm:text-4xl font-black leading-tight">{title}</h1>
            {lede && <p className="text-sm fb-muted leading-relaxed mt-2 max-w-xl">{lede}</p>}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {action}
            <button onClick={() => router.push("/dashboard")} className="fb-btn fb-btn-ghost text-sm">
              الداشبورد
            </button>
          </div>
        </div>

        {children}
      </div>
    </div>
  );
}
