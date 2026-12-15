"use client";

import { Suspense, useCallback, useMemo, type ComponentType } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  CalendarDays,
  ClipboardList,
  ExternalLink,
  Filter,
  FolderOpen,
  Gamepad2,
  Gift,
  GraduationCap,
  Headphones,
  ListChecks,
  MessageCircle,
  Mic,
  NotebookPen,
  Package,
  Presentation,
  ShoppingBag,
  Target,
  TrendingUp,
  Trophy,
  Users,
  Wand2,
  Zap,
  Coins,
  type LucideIcon,
} from "lucide-react";

/* ==========================================================================
   🗂️ واجهة التابات المشتركة — قلب المركز التعليمي الموحد والمجتمع والترفيه

   تابات علوية للمجموعات + تابات فرعية للصفحات، والـ URL بيتحدث
   (?g=&t=) فاللينكات والحفظ شغالين. ولو البنود عليها تصنيف خدمة
   (service) بيتظهر شريط فلتر بيصفّي الصفحات حسب الفئة اللي بتقدمها —
   وبيشيل تابات المجموعات لما الفلتر شغال (عرض مسطح حسب الخدمة).
   ========================================================================== */

export interface ServiceTabItem {
  id: string;
  label: string;
  latin?: string;
  service?: string;
  href?: string;
  comp?: ComponentType;
  hint?: string;
}

export interface ServiceTabGroup {
  id: string;
  label: string;
  latin?: string;
  items: ServiceTabItem[];
}

interface ServiceTabsProps {
  basePath: string;
  groups: ServiceTabGroup[];
  title: string;
  lede: string;
  /** أسماء breadcrumb — الأول ثابت والثاني عنوان الصفحة */
  crumbRoot?: string;
  /** تشغيل فلتر الفئات (لو البنود عليها تصنيف خدمة) */
  withFilter?: boolean;
}

/* سكيلتون موحد — الصفحة أعرض (max-w-7xl) عشان المحتوى يتنفس */
function ServiceShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen pb-24" dir="rtl" style={{ background: "var(--app-bg)" }}>
      <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">{children}</div>
    </main>
  );
}

/* --------------------------------------------------------------------------
   🔝 أيقونات الناف بار الكبيرة — بالمجموعة وبالصفحة. العرض بيسأل عن الـ id
   ويرسم الأيقونة اللي جنبه، فأسماء الصفحات تبقى واضحة من أول نظرة.
   -------------------------------------------------------------------------- */
const GROUP_ICONS: Record<string, LucideIcon> = {
  learning: BookOpen,
  ai: Bot,
  planning: CalendarDays,
  progress: TrendingUp,
  community: Users,
};

const ITEM_ICONS: Record<string, LucideIcon> = {
  courses: BookOpen,
  lessons: GraduationCap,
  workspace: FolderOpen,
  exams: ClipboardList,
  lectures: Mic,
  "final-survival": Zap,
  slides: Presentation,
  ai_chat: Bot,
  create: Wand2,
  planner: Target,
  missions: ListChecks,
  notebook: NotebookPen,
  tracks: Headphones,
  progress: TrendingUp,
  achievements: Trophy,
  community: Users,
  inbox: MessageCircle,
  referrals: Gift,
  games: Gamepad2,
  rewards: Coins,
  shop: ShoppingBag,
  inventory: Package,
};

function GroupIcon({ id, size = 20 }: { id: string; size?: number }) {
  const Icon = GROUP_ICONS[id];
  return Icon ? <Icon size={size} aria-hidden /> : null;
}

function ItemIcon({ id, size = 16 }: { id: string; size?: number }) {
  const Icon = ITEM_ICONS[id];
  return Icon ? <Icon size={size} aria-hidden /> : null;
}

function tabBtnStyle(active: boolean): React.CSSProperties {
  return {
    background: active ? "var(--accent)" : "var(--card-primary)",
    color: active ? "var(--on-accent)" : "var(--text)",
    border: "1px solid var(--rule)",
    boxShadow: active ? "0 4px 14px color-mix(in srgb, var(--accent) 30%, transparent)" : "none",
  };
}

/* --------------------------------------------------------------------------
   🔝 المستوى الثاني — صفحات المجموعة: ناف بار كبيرة واضحة.
   • ديسكتوب: شريط تابات عريض — اسم الصفحة بخط عريض 14px وأيقونة جنبه.
   • موبايل: شبكة كروت كبيرة (2 عمود) — الأسماء أوسع وأسهل للضغط.
   -------------------------------------------------------------------------- */
interface PageTabEntry {
  key: string;
  id: string;
  label: string;
  groupLabel?: string;
  active: boolean;
  onClick: () => void;
  /** صفحة سيرفرة — التاب نفسه لينك بيفتحها بنقرة واحدة (من غير شاشة وسيطة) */
  href?: string;
}

function PageTabs({ ariaLabel, items }: { ariaLabel: string; items: PageTabEntry[] }) {
  /* ديسكتوب: تاب عادي أو لينك مباشر — موبايل: نفس المنطق في شبكة كروت */
  const renderTab = (i: PageTabEntry, variant: "desktop" | "mobile") => {
    const common = {
      role: "tab",
      "aria-selected": i.active,
      className:
        variant === "desktop"
          ? "flex shrink-0 items-center gap-2 rounded-t-xl px-4 py-2.5 text-sm font-bold transition whitespace-nowrap"
          : "flex min-h-[56px] items-center gap-2.5 rounded-2xl px-3 py-2.5 text-start text-sm font-bold transition active:scale-[0.98]",
      style:
        variant === "desktop"
          ? ({
              background: i.active ? "var(--card-primary)" : "transparent",
              color: i.active ? "var(--text)" : "var(--muted)",
              borderBottom: i.active ? "3px solid var(--accent)" : "3px solid transparent",
            } as React.CSSProperties)
          : tabBtnStyle(i.active),
    };
    const icon = (
      <span
        aria-hidden
        style={{
          color: variant === "desktop" ? (i.active ? "var(--accent)" : "var(--muted)") : i.active ? "var(--on-accent)" : "var(--accent)",
          display: "inline-flex",
          flexShrink: 0,
        }}
      >
        <ItemIcon id={i.id} size={variant === "desktop" ? 16 : 18} />
      </span>
    );
    const label = (
      <span className="min-w-0">
        {i.label}
        {i.groupLabel ? (
          variant === "desktop" ? (
            <span className="text-[10px] opacity-50"> · {i.groupLabel}</span>
          ) : (
            <span className="block text-[10px] font-normal opacity-60">{i.groupLabel}</span>
          )
        ) : null}
      </span>
    );
    const arrow = i.href ? <ExternalLink size={11} aria-hidden className="opacity-50 shrink-0" /> : null;

    return i.href ? (
      <Link key={i.key} href={i.href} {...common}>
        {icon}
        {label}
        {arrow}
      </Link>
    ) : (
      <button key={i.key} onClick={i.onClick} {...common}>
        {icon}
        {label}
      </button>
    );
  };

  return (
    <>
      {/* ديسكتوب — تابات كبيرة */}
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="mt-3 hidden gap-1 overflow-x-auto border-b pb-0 -mx-1 px-1 sm:flex"
        style={{ borderColor: "var(--rule)", scrollbarWidth: "thin" }}
      >
        {items.map((i) => renderTab(i, "desktop"))}
      </div>

      {/* موبايل — شبكة كروت كبيرة */}
      <div role="tablist" aria-label={ariaLabel} className="mt-3 grid grid-cols-2 gap-2 sm:hidden">
        {items.map((i) => renderTab(i, "mobile"))}
      </div>
    </>
  );
}

function ServiceTabsContent({ basePath, groups, title, lede, crumbRoot, withFilter }: ServiceTabsProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const gParam = searchParams.get("g");
  const tParam = searchParams.get("t");
  const fParam = searchParams.get("f"); // 🏷️ فلتر الخدمة

  const defaultGroup = groups[0];
  const group = groups.find((g) => g.id === gParam) ?? defaultGroup;
  const item = group.items.find((i) => i.id === tParam) ?? group.items[0];
  const activeGroupId = group.id;

  /* 🏷️ الفلتر: لما يبقى شغال بنعرض كل الصفحات المطابقة من كل المجموعات
     في شريط تابات مسطّح — والضغطة بتوديك لتابها في مجموعته. */
  const allItems = useMemo(
    () => groups.flatMap((g) => g.items.map((i) => ({ ...i, groupId: g.id, groupLabel: g.label }))),
    [groups],
  );
  const services = useMemo(() => {
    const seen: string[] = [];
    for (const i of allItems) if (i.service && !seen.includes(i.service)) seen.push(i.service);
    return seen;
  }, [allItems]);
  const filtered = fParam ? allItems.filter((i) => i.service === fParam) : null;
  const filterActive = Boolean(filtered);
  const activeItem = filterActive
    ? (filtered?.find((i) => `${i.groupId}:${i.id}` === tParam) ?? filtered?.[0] ?? null)
    : null;

  const go = useCallback(
    (query: string) => {
      router.replace(`${basePath}?${query}`, { scroll: false });
    },
    [router, basePath],
  );

  return (
    <>
      {/* الترويسة */}
      <header className="mb-5">
        <nav aria-label="مسار التنقل" className="mb-3 flex items-center gap-2 text-xs" style={{ color: "var(--muted)" }}>
          <Link href="/dashboard" className="hover:underline" style={{ color: "var(--muted)" }}>
            الرئيسية
          </Link>
          <span aria-hidden>/</span>
          <span style={{ color: "var(--text)", fontWeight: 700 }}>{crumbRoot ?? title}</span>
        </nav>
        <h1 className="text-[22px] font-black tracking-tight sm:text-[26px]" style={{ color: "var(--text)" }}>
          {title}
        </h1>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          {lede}
        </p>
      </header>

      {/* 🏷️ فلتر الفئات */}
      {withFilter && services.length > 0 && (
        <div className="mb-3 flex items-center gap-2 flex-wrap" role="group" aria-label="فلتر حسب الخدمة">
          <span className="flex items-center gap-1 text-[11px] font-bold" style={{ color: "var(--muted)" }}>
            <Filter size={12} aria-hidden /> صنف حسب الخدمة:
          </span>
          {[{ id: null, label: "الكل" }, ...services.map((s) => ({ id: s, label: s }))].map((f) => {
            const active = f.id === null ? !fParam : fParam === f.id;
            return (
              <button
                key={f.label}
                onClick={() => go(f.id === null ? "" : `f=${encodeURIComponent(f.id)}`)}
                aria-pressed={active}
                className="rounded-full px-3 py-1 text-xs font-bold transition"
                style={{
                  background: active ? "var(--accent)" : "var(--card-primary)",
                  color: active ? "var(--on-accent)" : "var(--text)",
                  border: "1px solid var(--rule)",
                  opacity: active ? 1 : 0.85,
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      )}

      {/* 🔝 المستوى الأول — أزرار المجموعات الكبيرة: أيقونة + اسم واضح وكبير */}
      {!filterActive && (
        <div role="tablist" aria-label={`مجموعات ${title}`} className="flex gap-2 overflow-x-auto pb-3 -mx-1 px-1" style={{ scrollbarWidth: "thin" }}>
          {groups.map((g) => {
            const active = g.id === activeGroupId;
            return (
              <button
                key={g.id}
                role="tab"
                aria-selected={active}
                onClick={() => go(`g=${encodeURIComponent(g.id)}&t=${encodeURIComponent(g.items[0].id)}`)}
                className="flex shrink-0 items-center gap-2.5 rounded-2xl px-5 py-3 text-[15px] font-black transition whitespace-nowrap active:scale-[0.98]"
                style={{
                  background: active ? "var(--accent)" : "var(--card-primary)",
                  color: active ? "var(--on-accent)" : "var(--text)",
                  border: `1.5px solid ${active ? "transparent" : "var(--rule)"}`,
                  boxShadow: active ? "0 6px 18px color-mix(in srgb, var(--accent) 32%, transparent)" : "none",
                }}
              >
                <span aria-hidden style={{ color: active ? "var(--on-accent)" : "var(--accent)", display: "inline-flex" }}>
                  <GroupIcon id={g.id} />
                </span>
                {g.label}
                {g.latin && <span className="hidden md:inline text-[10px] font-mono opacity-60" dir="ltr">{g.latin}</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* تابات الصفحات — جوه المجموعة، أو مسطّحة مع نتايج الفلتر */}
      {filterActive && filtered ? (
        <PageTabs
          ariaLabel={`نتايج فلتر ${fParam}`}
          items={filtered.map((i) => ({
            key: `${i.groupId}:${i.id}`,
            id: i.id,
            label: i.label,
            groupLabel: i.groupLabel,
            active: activeItem ? i.groupId === activeItem.groupId && i.id === activeItem.id : false,
            onClick: () =>
              go(
                `f=${encodeURIComponent(fParam ?? "")}&g=${encodeURIComponent(i.groupId)}&t=${encodeURIComponent(
                  `${i.groupId}:${i.id}`,
                )}`,
              ),
            href: i.href,
          }))}
        />
      ) : (
        <PageTabs
          ariaLabel={`صفحات ${group.label}`}
          items={group.items.map((i) => ({
            key: i.id,
            id: i.id,
            label: i.label,
            active: i.id === item.id,
            onClick: () => go(`g=${encodeURIComponent(activeGroupId)}&t=${encodeURIComponent(i.id)}`),
            href: i.href,
          }))}
        />
      )}

      {/* وصف التاب النشط */}
      {(filterActive ? activeItem?.hint : item.hint) && (
        <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
          {filterActive ? activeItem?.hint : item.hint}
        </p>
      )}

      {/* المحتوى */}
      <section className="mt-4 rounded-2xl border p-4 sm:p-6" style={{ background: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 28px var(--shade)" }} role="tabpanel">
        {filterActive && activeItem ? (
          activeItem.comp ? (
            <ActivePane comp={activeItem.comp} />
          ) : activeItem.href ? (
            <LinkOut href={activeItem.href} label={activeItem.label} />
          ) : null
        ) : !filterActive && item ? (
          item.comp ? (
            <ActivePane comp={item.comp} />
          ) : item.href ? (
            <LinkOut href={item.href} label={item.label} />
          ) : null
        ) : null}
      </section>
    </>
  );
}

function ActivePane({ comp: Comp }: { comp: ComponentType }) {
  return <Comp />;
}

/* تاب لينك — صفحة سيرفرة (بتبني على السيرفر) بتتفتح كمستقلة */
function LinkOut({ href, label }: { href: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center">
      <p className="text-sm font-bold" style={{ color: "var(--text)" }}>
        «{label}» صفحة بتبني على السيرفر — بتتفتح في صفحتها الكاملة.
      </p>
      <Link
        href={href}
        className="inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-black transition hover:brightness-110 active:scale-[0.98]"
        style={{ background: "var(--accent)", color: "var(--on-accent)" }}
      >
        افتح {label} <ArrowLeft size={16} aria-hidden />
        <ExternalLink size={13} aria-hidden className="opacity-70" />
      </Link>
    </div>
  );
}

export default function ServiceTabs(props: ServiceTabsProps) {
  return (
    <ServiceShell>
      <Suspense fallback={<div className="h-64 rounded-2xl bg-[var(--rule)] animate-pulse" aria-hidden />}>
        <ServiceTabsContent {...props} />
      </Suspense>
    </ServiceShell>
  );
}
