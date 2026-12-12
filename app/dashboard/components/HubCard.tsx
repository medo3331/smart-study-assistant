"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid, X } from "lucide-react";
import { HUB_LINK_GROUPS, hubTabHref } from "./hub-links";

/* ==========================================================================
   كرت المركز الموحد — ثابت في الداشبورد

   كرت دايمي بيورّي كل صفحات المنصة في شريط بيتحرك (marquee) — الضغطة
   على أي صفحة بتفتحها كتاب في المركز /dashboard/hub. الكارت يقبل
   الإخفاء (X → localStorage) وبيرجع بزر صغير عشان يبقى اختياري مش نهائي.
   ========================================================================== */

const HIDE_KEY = "magicly_hub_card_hidden";

export function HubCard() {
  const [hidden, setHidden] = useState<boolean | null>(null);

  useEffect(() => {
    // قراءة localStorage بعد الماونت عشان مفيش hydration mismatch
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage نظام خارجي؛ القراءة بعد الماونت مقصودة
      setHidden(localStorage.getItem(HIDE_KEY) === "1");
    } catch {
      setHidden(false);
    }
  }, []);

  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(HIDE_KEY, "1");
    } catch {}
  };

  const restore = () => {
    setHidden(false);
    try {
      localStorage.removeItem(HIDE_KEY);
    } catch {}
  };

  if (hidden === null) return null; // لحد ما نقرا التخزين — مفيش وميض

  // مخفي → سطر رفيع واحد يسمح برجّعه (نفس نمط «رجّع رفيقك»)
  if (hidden) {
    return (
      <button
        type="button"
        onClick={restore}
        className="mono w-full text-xs text-ink-soft hover:text-ink border border-dashed border-rule rounded-[var(--r-sm)] py-2.5 hover:bg-paper-3 transition"
      >
        اعرض كرت المركز الموحد 🏛️
      </button>
    );
  }

  // كل بنود المركز في صف واحد متكرر مرتين عشان اللوب يبقى سلس
  const chips = HUB_LINK_GROUPS.flatMap((g) =>
    g.items.map((i) => ({ groupId: g.id, groupLabel: g.label, id: i.id, label: i.label, href: i.href })),
  );

  return (
    <section
      aria-label="المركز الموحد — كل صفحات المنصة"
      className="rounded-2xl border overflow-hidden"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 4px 18px var(--shade)" }}
    >
      {/* رأس الكرت */}
      <div className="flex items-center gap-3 px-4 pt-3.5 pb-2.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
          style={{ backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" }}
          aria-hidden
        >
          <LayoutGrid size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-black text-[var(--text)] leading-snug">المركز الموحد</h2>
          <p className="text-xs text-[var(--text-muted)] leading-snug">
            كل صفحات المنصة في صفحة واحدة بتابات — افتح أي صفحة من الشريط تحت
          </p>
        </div>
        <Link
          href="/dashboard/hub"
          className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-white transition hover:opacity-90"
        >
          افتح المركز
        </Link>
        <button
          type="button"
          onClick={hide}
          aria-label="إخفاء كرت المركز الموحد — تقدر ترجّعه في أي وقت"
          title="إخفاء الكرت"
          className="shrink-0 rounded-full p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--rule)] hover:text-[var(--text)]"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      {/* شريط الصفحات المتحرك — بيقف لما الماوس يقف عليه */}
      <div className="hub-marquee relative border-t" style={{ borderColor: "var(--rule)" }}>
        <div className="hub-marquee-track">
          {[0, 1].map((copy) => (
            <div key={copy} className="hub-marquee-seq" aria-hidden={copy === 1}>
              {chips.map((c) => (
                <Link
                  key={`${copy}-${c.groupId}-${c.id}`}
                  href={c.href ?? hubTabHref(c.groupId, c.id)}
                  tabIndex={copy === 1 ? -1 : undefined}
                  className="hub-chip"
                  title={`${c.label} — ${c.groupLabel}`}
                >
                  <span className="hub-chip-dot" aria-hidden />
                  {c.label}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
