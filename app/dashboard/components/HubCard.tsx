"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LayoutGrid, X } from "lucide-react";
import { HUB_CORE_GROUPS, HUB_LOUNGE_GROUPS, BILLING_LINKS, hubTabHref } from "./hub-links";

/* ==========================================================================
   كرت المركز الموحد — ثابت في الداشبورد

   كرت دايمي مصنّف بالفئة: شريط بيتحرك بصفحات الدراسة (المركز الموحد)،
   وشريط تاني بالترفيه والمجتمع (الجزء المنفصل /dashboard/lounge)،
   ولينكات الباقة والرصيد. الضغطة على أي صفحة بتفتحها في مكانها.
   الكارت يقبل الإخفاء (X → localStorage) وبرجع بزر صغير.
   ========================================================================== */

const HIDE_KEY = "magicly_hub_card_hidden";

interface Chip {
  key: string;
  label: string;
  href: string;
}

function marqueeRow(chips: Chip[], ariaLabel: string) {
  return (
    <div className="hub-marquee relative" role="group" aria-label={ariaLabel}>
      <div className="hub-marquee-track">
        {[0, 1].map((copy) => (
          <div key={copy} className="hub-marquee-seq" aria-hidden={copy === 1}>
            {chips.map((c) => (
              <Link
                key={`${copy}-${c.key}`}
                href={c.href}
                tabIndex={copy === 1 ? -1 : undefined}
                className="hub-chip"
              >
                <span className="hub-chip-dot" aria-hidden />
                {c.label}
              </Link>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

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

  /* 📚 صفحات الدراسة — المركز الموحد */
  const studyChips: Chip[] = HUB_CORE_GROUPS.flatMap((g) =>
    g.items.map((i) => ({
      key: `${g.id}:${i.id}`,
      label: i.label,
      href: i.href ?? hubTabHref("/dashboard/hub", g.id, i.id),
    })),
  );

  /* 🎮 المجتمع والترفيه — الجزء المنفصل */
  const funChips: Chip[] = HUB_LOUNGE_GROUPS.flatMap((g) =>
    g.items.map((i) => ({
      key: `${g.id}:${i.id}`,
      label: i.label,
      href: i.href ?? hubTabHref("/dashboard/lounge", g.id, i.id),
    })),
  );

  return (
    <section
      aria-label="المركز الموحد — كل صفحات المنصة مصنّفة"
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
            كل صفحاتك مصنّفة حسب الفئة — افتح أي صفحة من الشريط
          </p>
        </div>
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

      {/* 📚 الدراسة — المركز الموحد */}
      <div className="border-t" style={{ borderColor: "var(--rule)" }}>
        <div className="flex items-center justify-between gap-2 px-4 pt-2">
          <p className="text-[11px] font-black" style={{ color: "var(--muted)" }}>📚 دراستك وخدماتك</p>
          <Link href="/dashboard/hub" className="text-[11px] font-bold shrink-0" style={{ color: "var(--accent)" }}>
            كل الصفحات ←
          </Link>
        </div>
        {marqueeRow(studyChips, "صفحات الدراسة والخدمات")}
      </div>

      {/* 🎮 المجتمع والترفيه — الجزء المنفصل */}
      <div className="border-t" style={{ borderColor: "var(--rule)" }}>
        <div className="flex items-center justify-between gap-2 px-4 pt-2">
          <p className="text-[11px] font-black" style={{ color: "var(--muted)" }}>🎮 المجتمع والترفيه</p>
          <Link href="/dashboard/lounge" className="text-[11px] font-bold shrink-0" style={{ color: "var(--accent)" }}>
            الجزء كامل ←
          </Link>
        </div>
        {marqueeRow(funChips, "صفحات المجتمع والترفيه")}
      </div>

      {/* 💎 الباقة والرصيد — لينكات مباشرة */}
      <div
        className="flex items-center gap-2 flex-wrap px-4 py-2.5 border-t"
        style={{ borderColor: "var(--rule)", background: "color-mix(in srgb, var(--accent) 5%, var(--card-primary))" }}
        role="group"
        aria-label="الباقة والرصيد"
      >
        <p className="text-[11px] font-black" style={{ color: "var(--muted)" }}>💎 الباقة والرصيد</p>
        {BILLING_LINKS.map((b) => (
          <Link
            key={b.id}
            href={b.href ?? "/dashboard/balance"}
            className="hub-chip"
          >
            {b.label}
          </Link>
        ))}
      </div>
    </section>
  );
}
