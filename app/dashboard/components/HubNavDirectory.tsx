"use client";

import Link from "next/link";
import { HUB_CORE_GROUPS, hubTabHref } from "./hub-links";

/* ==========================================================================
   دليل المركز داخل قائمة التنقل

   نفس مصدر صفحات المركز المستخدم في /dashboard/hub، فمفيش نسخة يدوية
   تختلف عنها. القائمة طويلة لكنها مقسمة بأقسام وقابلة للسكرول، فتحت بالهور
   في الشريط الجانبي وبالضغط في درج الموبايل.
   ========================================================================== */

export function HubNavDirectory({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="max-h-[60vh] overflow-y-auto px-1 pb-1">
      <Link
        href="/dashboard/hub"
        onClick={onNavigate}
        className="flex min-h-[40px] items-center rounded-[var(--r-sm)] px-3 py-2 text-xs font-bold text-ink transition hover:bg-paper-3"
      >
        كل المركز التعليمي
      </Link>

      {HUB_CORE_GROUPS.map((group) => (
        <div key={group.id} className="mt-2">
          <p className="px-3 pb-1 text-[0.65rem] font-bold text-ink-soft/70">
            {group.label}
          </p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const href = item.href ?? hubTabHref("/dashboard/hub", group.id, item.id);
              return (
                <li key={item.id}>
                  <Link
                    href={href}
                    onClick={onNavigate}
                    className="flex min-h-[38px] items-center rounded-[var(--r-sm)] px-3 py-2 text-xs text-ink-soft transition hover:bg-paper-3 hover:text-ink"
                  >
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
