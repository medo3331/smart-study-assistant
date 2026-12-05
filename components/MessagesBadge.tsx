"use client";

// ===========================================================================
// MAGICLY — C20: بادج الرسايل غير المقروءة في الشريط العلوي
// ---------------------------------------------------------------------------
// بيجري polling كل 60 ثانية على /api/conversations/unread-count (بيرجع 0
// لو مش مسجّل — فمش محتاج فحص auth) وبيعرض أيقونة رسايل بعدد غير المقروء.
// ===========================================================================

import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";

export default function MessagesBadge() {
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/conversations/unread-count", { cache: "no-store" });
        const data = await res.json();
        if (alive && data.success) setUnread(Number(data.unread) || 0);
      } catch { /* تجاهل */ }
    };
    void load();
    const t = setInterval(load, 60_000);
    // تحديث فوري لما المستخدم يرجع من صفحة الرسايل
    window.addEventListener("focus", load);
    window.addEventListener("magicly:messages-read", load);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener("focus", load);
      window.removeEventListener("magicly:messages-read", load);
    };
  }, []);

  return (
    <Link
      href="/inbox"
      className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100"
      title="الرسايل"
      aria-label={unread > 0 ? `الرسايل — ${unread} غير مقروءة` : "الرسايل"}
    >
      <MessageCircle className="h-5 w-5" />
      {unread > 0 && (
        <span className="absolute -top-0.5 -left-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-[var(--on-accent)]">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
