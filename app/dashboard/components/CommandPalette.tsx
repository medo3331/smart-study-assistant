"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { NAV_GROUPS, type NavItemDef, type NavSignal } from "./nav-config";
import { NAV_ICONS } from "./nav-icons";
import { performNavAction } from "@/lib/nav-actions";
import { useIsOwner } from "./use-is-owner";

/* ==========================================================================
   Command Palette — بحث سريع (Ctrl+K / ⌘K)

   المشكلة اللي بيحلها: قايمة التنقل فيها ~40 بند في 10 مجموعات — الطالب
   اللي عارف اسم الأداة مش محتاج يفتح كل درج يدوّر عليها. الـ Palette بيقرأ
   نفس `NAV_GROUPS` (مصدر الحقيقة الواحد) وبينقّل بنفس `performNavAction`
   بتاع الشريط — فأي بند جديد في القايمة بيظهر هنا أوتوماتيك.

   التشغيل:
   - Ctrl+K / ⌘K من أي مكان.
   - زرار «بحث سريع» فوق قايمة التنقل (زرار الشريط بيبعت `magic-palette:open`).
   - Escape يقفل، وسهم تحت/فوق + Enter للتنقّل بكيبورد.
   ========================================================================== */

const OPEN_EVENT = "magic-palette:open";

/** تطبيع النص العربي للبحث: شيل تشكيل، وحّد الهمزات والتاء المربوطة والألف المقصورة. */
function normalizeAr(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670]/g, "") // تشكيل + ألف خنجرية
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ـًٌٍَُِّْ]/g, "")
    .trim();
}

interface PaletteRow {
  item: NavItemDef;
  groupTitle: string;
}

export function CommandPalette({ onSignal }: { onSignal?: (signal: NavSignal) => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const isOwner = useIsOwner();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  /* كل البنود المتاحة — بنفلتر الأدمن قبل التسطيح عشان مايتدورش عليه */
  const rows: PaletteRow[] = useMemo(() => {
    const out: PaletteRow[] = [];
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        if (item.ownerOnly && !isOwner) continue;
        out.push({ item, groupTitle: group.title });
      }
    }
    return out;
  }, [isOwner]);

  const results = useMemo(() => {
    const q = normalizeAr(query);
    if (!q) return rows;
    return rows.filter(
      ({ item }) =>
        normalizeAr(item.label).includes(q) ||
        item.latin.toLowerCase().includes(q)
    );
  }, [rows, query]);

  /* فتح: Ctrl+K / ⌘K أو الحدث اللي بيبعته زرار الشريط.
     إعادة ضبط البحث هنا في الحدث نفسه — مش في إفكت بعد الفتح. */
  const openPalette = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) {
          setOpen(false);
        } else {
          openPalette();
        }
      }
    };
    const onOpen = () => openPalette();
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [open, openPalette]);

  /* لما يفتح: ركّز على خانة البحث */
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open]);

  const close = useCallback(() => setOpen(false), []);

  const activate = useCallback(
    (row: PaletteRow) => {
      close();
      performNavAction(row.item, {
        pathname,
        navigate: (href) => router.push(href),
        onSignal,
      });
    },
    [close, pathname, router, onSignal]
  );

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = results[activeIndex];
      if (row) activate(row);
    }
  };

  /* الخيار النشط يفضل ظاهر في القايمة القابلة للسكرول */
  useEffect(() => {
    listRef.current
      ?.querySelectorAll("li")
      [activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[500] flex items-start justify-center bg-ink/45 backdrop-blur-sm p-4 pt-[12vh]"
      onClick={close}
      role="presentation"
    >
      <div
        role="dialog"
        aria-label="بحث سريع في المنصة"
        className="sheet-card card-lift w-full max-w-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* خانة البحث */}
        <div className="flex items-center gap-2.5 border-b border-rule px-4 py-3">
          <Search size={16} className="text-ink-soft shrink-0" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKey}
            placeholder="دوّر على أي أداة… (مواد، امتحانات، مهام…)"
            aria-label="ابحث في أدوات المنصة"
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-sm text-ink placeholder:text-ink-soft/60"
            autoComplete="off"
          />
          <kbd className="mono text-[0.62rem] text-ink-soft/70 border border-rule rounded px-1.5 py-0.5 hidden sm:inline">
            Esc
          </kbd>
        </div>

        {/* النتائج */}
        {results.length === 0 ? (
          <p className="px-4 py-6 text-sm text-ink-soft text-center">
            مفيش نتيجة لـ«{query}» — جرّب اسم تاني.
          </p>
        ) : (
          <ul ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5 space-y-0.5 list-none m-0">
            {results.map(({ item, groupTitle }, i) => {
              const Icon = NAV_ICONS[item.icon];
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(i)}
                    onClick={() => activate({ item, groupTitle })}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[40px] rounded-[var(--r-sm)] text-right transition-colors ${
                      i === activeIndex ? "bg-paper-3 text-ink" : "text-ink-soft"
                    }`}
                  >
                    <Icon size={16} strokeWidth={1.8} className="shrink-0" aria-hidden />
                    <span className="flex-1 min-w-0 text-sm font-medium truncate">{item.label}</span>
                    <span className="mono text-[0.6rem] text-ink-soft/60 shrink-0 hidden sm:inline">
                      {groupTitle}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
