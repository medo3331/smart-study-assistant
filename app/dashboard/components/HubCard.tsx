"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, LayoutGrid, X } from "lucide-react";
import {
  BILLING_LINKS,
  HUB_CORE_GROUPS,
  HUB_LOUNGE_GROUPS,
  hubTabHref,
  type HubLinkItem,
} from "./hub-links";

/* ==========================================================================
   كرت الداشبورد — مداخل قليلة وواضحة في البداية

   كان شريط طويل بيعرض كل الصفحات دفعة واحدة. دلوقتي الداشبورد بيعرض
   أربع مداخل مفيدة، والدليل الكامل باقي في عنصر details بنقرة واحدة.
   مفيش ميزة اتشالت من المنتج.
   ========================================================================== */

const HIDE_KEY = "magicly_hub_card_hidden";

const PRIMARY_LINKS = [
  {
    key: "workspace",
    label: "مساحة العمل",
    hint: "الشات والمصادر والأدوات",
    icon: "📚",
    href: "/dashboard/workspace",
  },
  {
    key: "courses",
    label: "المواد والدروس",
    hint: "خطة مذاكرتك",
    icon: "📖",
    href: "/dashboard/hub?g=learning&t=courses",
  },
  {
    key: "planner",
    label: "المخطط",
    hint: "نظّم أيامك ومهامك",
    icon: "🗓️",
    href: "/dashboard/planner",
  },
  {
    key: "progress",
    label: "تقدمي",
    hint: "التقدّم والإنجازات",
    icon: "📈",
    href: "/dashboard/progress",
  },
] as const;

function directoryHref(groupId: string, item: HubLinkItem): string {
  if (item.href) return item.href;
  const basePath = HUB_LOUNGE_GROUPS.some((group) => group.id === groupId)
    ? "/dashboard/lounge"
    : "/dashboard/hub";
  return hubTabHref(basePath, groupId, item.id);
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

  if (hidden) {
    return (
      <button
        type="button"
        onClick={restore}
        className="mono w-full text-xs text-ink-soft hover:text-ink border border-dashed border-rule rounded-[var(--r-sm)] py-2.5 hover:bg-paper-3 transition"
      >
        اعرض مداخل مساحتك 🏛️
      </button>
    );
  }

  const directoryGroups = [...HUB_CORE_GROUPS, ...HUB_LOUNGE_GROUPS];

  return (
    <section
      aria-label="مداخل مساحتك — الدروس والمصادر والتقدم"
      className="rounded-2xl border overflow-hidden"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 4px 18px var(--shade)" }}
    >
      <div className="flex items-center gap-3 px-4 pt-3.5 pb-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]"
          style={{ backgroundColor: "color-mix(in srgb, var(--accent) 14%, transparent)" }}
          aria-hidden
        >
          <LayoutGrid size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-black text-[var(--text)] leading-snug">مساحتك</h2>
          <p className="text-xs text-[var(--text-muted)] leading-snug">
            المداخل الأساسية أولًا — وكل الأدوات في مكان واحد.
          </p>
        </div>
        <button
          type="button"
          onClick={hide}
          aria-label="إخفاء كرت مساحتك — تقدر ترجّعه في أي وقت"
          title="إخفاء الكرت"
          className="shrink-0 rounded-full p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--rule)] hover:text-[var(--text)]"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 px-4 pb-4 lg:grid-cols-4">
        {PRIMARY_LINKS.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            className="group rounded-xl border px-3 py-3 transition hover:bg-paper-3"
            style={{ borderColor: "var(--rule)" }}
          >
            <span className="text-xl" aria-hidden>{item.icon}</span>
            <span className="mt-2 block text-xs font-black text-[var(--text)]">{item.label}</span>
            <span className="mt-0.5 block text-[10px] leading-relaxed text-[var(--text-muted)]">{item.hint}</span>
          </Link>
        ))}
      </div>

      <details className="group border-t" style={{ borderColor: "var(--rule)" }}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-xs font-bold text-[var(--text-muted)] transition hover:bg-paper-3 [&::-webkit-details-marker]:hidden">
          <span>كل الأدوات والمزايا</span>
          <ChevronDown size={15} aria-hidden className="transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid gap-4 border-t px-4 py-4 sm:grid-cols-2" style={{ borderColor: "var(--rule)" }}>
          {directoryGroups.map((group) => (
            <div key={group.id}>
              <p className="mb-2 text-[11px] font-black text-[var(--text)]">{group.label}</p>
              <div className="flex flex-wrap gap-1.5">
                {group.items.map((item) => (
                  <Link
                    key={item.id}
                    href={directoryHref(group.id, item)}
                    className="rounded-full border px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] transition hover:bg-paper-3 hover:text-[var(--text)]"
                    style={{ borderColor: "var(--rule)" }}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
          <div>
            <p className="mb-2 text-[11px] font-black text-[var(--text)]">الباقة والرصيد</p>
            <div className="flex flex-wrap gap-1.5">
              {BILLING_LINKS.map((item) => (
                <Link
                  key={item.id}
                  href={item.href ?? "/dashboard/balance"}
                  className="rounded-full border px-2.5 py-1 text-[11px] font-semibold text-[var(--text-muted)] transition hover:bg-paper-3 hover:text-[var(--text)]"
                  style={{ borderColor: "var(--rule)" }}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
