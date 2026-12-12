"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid, X } from "lucide-react";

/* ==========================================================================
   تنبيه المركز الموحد — يظهر مرة واحدة أعلى الداشبورد ثم يختفي

   بعد ما القايمة الجانبية اتقلصت، الطالب (خصوصًا الجديد) لازم يعرف
   إن كل الصفحات بقت تابات في /dashboard/hub. البانر ده بيقولها مرة
   واحدة، وبعد الإغلاق (localStorage) مايظهرش تاني — والجولة التعريفية
   (جولة مع ماجيك) فيها محطة كاملة بتشرح المركز.
   ========================================================================== */

const DISMISS_KEY = "magicly_hub_banner_dismissed";

export function HubWelcomeBanner() {
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    // قراءة localStorage بعد الماونت عشان مفيش hydration mismatch
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage نظام خارجي؛ القراءة بعد الماونت مقصودة
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  if (dismissed !== false) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {}
  };

  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-2xl border border-[var(--rule)] px-4 py-3"
      style={{ backgroundColor: "var(--card-primary)", boxShadow: "0 2px 10px var(--shade)" }}
    >
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
        style={{ backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" }}
        aria-hidden
      >
        <LayoutGrid size={18} />
      </span>
      <p className="min-w-0 flex-1 text-sm font-semibold text-[var(--text)] leading-relaxed">
        كل صفحات المنصة بقت في مكان واحد —{" "}
        <span className="font-bold text-[var(--accent)]">المركز الموحد</span>: المواد، الدروس، مساحة العمل، المخطط، المتجر، وإعداداتك كلها تابات في صفحة واحدة.
      </p>
      <Link
        href="/dashboard/hub"
        className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-white transition hover:opacity-90"
      >
        شوّهني
      </Link>
      <button
        type="button"
        onClick={dismiss}
        aria-label="إغلاق تنبيه المركز الموحد — لن يظهر مرة أخرى"
        className="shrink-0 rounded-full p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--rule)] hover:text-[var(--text)]"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}
