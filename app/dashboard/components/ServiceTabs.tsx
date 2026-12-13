"use client";

import { Suspense, useCallback, useMemo, type ComponentType } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink, Filter } from "lucide-react";

/* ==========================================================================
   🗂️ واجهة التابات المشتركة — قلب المركز الموحد والمجتمع والترفيه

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

/* سكيلتون موحد */
function ServiceShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen pb-24" dir="rtl" style={{ background: "var(--app-bg)" }}>
      <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6">{children}</div>
    </main>
  );
}

function tabBtnStyle(active: boolean): React.CSSProperties {
  return {
    background: active ? "var(--accent)" : "var(--card-primary)",
    color: active ? "var(--on-accent)" : "var(--text)",
    border: "1px solid var(--rule)",
    boxShadow: active ? "0 4px 14px color-mix(in srgb, var(--accent) 30%, transparent)" : "none",
  };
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

      {/* تابات المجموعات — متخفيين وقت الفلتر (عرض مسطّح حسب الخدمة) */}
      {!filterActive && (
        <div role="tablist" aria-label={`مجموعات ${title}`} className="flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1" style={{ scrollbarWidth: "thin" }}>
          {groups.map((g) => {
            const active = g.id === activeGroupId;
            return (
              <button
                key={g.id}
                role="tab"
                aria-selected={active}
                onClick={() => go(`g=${encodeURIComponent(g.id)}&t=${encodeURIComponent(g.items[0].id)}`)}
                className="shrink-0 rounded-full px-4 py-2 text-sm font-bold transition whitespace-nowrap"
                style={tabBtnStyle(active)}
              >
                {g.label}
                {g.latin && <span className="hidden sm:inline text-[10px] font-mono opacity-60 mr-1.5" dir="ltr">{g.latin}</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* تابات الصفحات — جوه المجموعة، أو مسطّحة مع نتايج الفلتر */}
      {filterActive && filtered ? (
        <div role="tablist" aria-label={`نتايج فلتر ${fParam}`} className="mt-3 flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1 border-b" style={{ borderColor: "var(--rule)", scrollbarWidth: "thin" }}>
          {filtered.map((i) => {
            const active = activeItem ? i.groupId === activeItem.groupId && i.id === activeItem.id : false;
            return (
              <button
                key={`${i.groupId}:${i.id}`}
                role="tab"
                aria-selected={active}
                onClick={() => go(`f=${encodeURIComponent(fParam ?? "")}&g=${encodeURIComponent(i.groupId)}&t=${encodeURIComponent(`${i.groupId}:${i.id}`)}`)}
                className="shrink-0 rounded-t-xl px-3.5 py-2 text-xs font-bold transition whitespace-nowrap"
                style={{
                  background: active ? "var(--card-primary)" : "transparent",
                  color: active ? "var(--text)" : "var(--muted)",
                  borderBottom: active ? "2.5px solid var(--accent)" : "2.5px solid transparent",
                }}
              >
                {i.label}
                <span className="opacity-50 mr-1 text-[10px]">· {i.groupLabel}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div role="tablist" aria-label={`صفحات ${group.label}`} className="mt-3 flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1 border-b" style={{ borderColor: "var(--rule)", scrollbarWidth: "thin" }}>
          {group.items.map((i) => {
            const active = i.id === item.id;
            return (
              <button
                key={i.id}
                role="tab"
                aria-selected={active}
                onClick={() => go(`g=${encodeURIComponent(activeGroupId)}&t=${encodeURIComponent(i.id)}`)}
                className="shrink-0 rounded-t-xl px-3.5 py-2 text-xs font-bold transition whitespace-nowrap"
                style={{
                  background: active ? "var(--card-primary)" : "transparent",
                  color: active ? "var(--text)" : "var(--muted)",
                  borderBottom: active ? "2.5px solid var(--accent)" : "2.5px solid transparent",
                }}
              >
                {i.label}
              </button>
            );
          })}
        </div>
      )}

      {/* وصف التاب النشط */}
      {(filterActive ? activeItem?.hint : item.hint) && (
        <p className="mt-3 text-xs" style={{ color: "var(--muted)" }}>
          {filterActive ? activeItem?.hint : item.hint}
        </p>
      )}

      {/* المحتوى */}
      <section className="mt-4 rounded-2xl border p-4 sm:p-5" style={{ background: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 28px var(--shade)" }} role="tabpanel">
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
