"use client";

import { Suspense, useCallback, type ComponentType } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { HubEmbedContext } from "../components/HubEmbedContext";
import { HUB_LINK_GROUPS, type HubLinkGroup, type HubLinkItem } from "../components/hub-links";

/* ==========================================================================
   🏛️ المركز الموحد — /dashboard/hub

   كل صفحات القايمة الجانبية في صفحة واحدة مرتبة: تابات للمجموعات فوق
   وتابات فرعية للصفحات داخل كل مجموعة. المحتوى بيتحمّل كسولًا — كل تاب
   بيجيب مكوّن صفحته الحقيقي (نفس الكود اللي كان في الصفحة المستقلة)
   أول ما يتفتح، والـ URL بيتحدث (?g=&t=) فاللينكات والحفظ شغالين.

   بنود الإشارات (وضع التركيز، الجولة، المتصدرين...) فضلت في القايمة
   الجانبية لأنها بتشغّل مودالات الداشبورد — دي مش صفحات.
   ========================================================================== */

type HubLoader = () => Promise<ComponentType>;

interface HubItem extends HubLinkItem {
  /** تاب مدموج — مكوّن حقيقي بيتحمّل كسولًا */
  loader?: HubLoader;
  /** وصف قصير يظهر تحت اسم التاب النشط */
  hint?: string;
}

interface HubGroup extends HubLinkGroup {
  items: HubItem[];
}

/* ⚡ التحميل الكسول: كل مكوّن بيجي في حزمة لوحده أول ما تابه يتفتح */
const lazy = (loader: HubLoader, label: string): ComponentType =>
  dynamic(loader, {
    ssr: false,
    loading: () => (
      <div className="space-y-3" aria-busy="true" aria-label={`جاري تحميل ${label}`}>
        <div className="h-24 rounded-2xl bg-[var(--rule)] animate-pulse" aria-hidden />
        <div className="h-48 rounded-2xl bg-[var(--rule)] animate-pulse" aria-hidden />
      </div>
    ),
  });

/* ---------------------------------------------------------------------------
   لوادر مكوّنات التابات — البنية (المجموعات والبنود) من hub-links.ts
   (المصدر الوحيد اللي كرت الداشبورد بيقراله كمان).
   البنود اللي ليها href في hub-links بتبقى تاب لينك (صفحة سيرفرة).
--------------------------------------------------------------------------- */
const LOADERS: Record<string, HubLoader> = {
  courses: () => import("@/app/dashboard/courses/page").then((m) => m.default as ComponentType),
  lessons: () => import("@/app/lessons/page").then((m) => m.default as ComponentType),
  workspace: () => import("@/app/dashboard/workspace/page").then((m) => m.default as ComponentType),
  slides: () => import("@/app/dashboard/slides/page").then((m) => m.default as ComponentType),
  ai_chat: () => import("@/components/unified-ai/UnifiedChat").then((m) => m.UnifiedChat as ComponentType),
  create: () => import("@/components/ai/AiStudioTabs").then((m) => m.AiStudioTabs as ComponentType),
  planner: () => import("@/app/dashboard/planner/page").then((m) => m.default as ComponentType),
  missions: () => import("@/app/missions/page").then((m) => m.default as ComponentType),
  notebook: () => import("@/components/notes/NotesLibrary").then((m) => m.default as ComponentType),
  tracks: () => import("@/app/dashboard/tracks/page").then((m) => m.default as ComponentType),
  worship: () => import("@/app/worship/page").then((m) => m.default as ComponentType),
  progress: () => import("@/app/dashboard/progress/page").then((m) => m.default as ComponentType),
  achievements: () => import("@/app/dashboard/achievements/page").then((m) => m.default as ComponentType),
  inventory: () => import("@/app/inventory/page").then((m) => m.default as ComponentType),
  community: () => import("@/app/community/page").then((m) => m.default as ComponentType),
  inbox: () => import("@/components/messaging/InboxClient").then((m) => m.default as ComponentType),
  referrals: () => import("@/app/dashboard/referrals/page").then((m) => m.default as ComponentType),
  shop: () => import("@/app/shop/page").then((m) => m.default as ComponentType),
  games: () => import("@/app/games/page").then((m) => m.default as ComponentType),
  rewards: () => import("@/app/rewards/page").then((m) => m.default as ComponentType),
  balance: () => import("@/app/dashboard/balance/page").then((m) => m.default as ComponentType),
  profile: () => import("@/app/dashboard/profile/page").then((m) => m.default as ComponentType),
  settings: () => import("@/app/dashboard/settings/page").then((m) => m.default as ComponentType),
  career: () => import("@/app/dashboard/career/page").then((m) => m.default as ComponentType),
};

const HUB_GROUPS: HubGroup[] = HUB_LINK_GROUPS.map((g) => ({
  ...g,
  items: g.items.map((i) => ({ ...i, loader: LOADERS[i.id] })),
}));

const DEFAULT_GROUP = "learning";

/* ⚡ كومبوننتات التابات بتتعمل dynamic مرة واحدة على مستوى الموديل —
   هوية الكومبوننت ثابتة عبر الرندرات (قاعدة static-components). */
const HUB_COMPS: Record<string, ComponentType> = {};
for (const g of HUB_GROUPS) {
  for (const i of g.items) {
    if (i.loader) HUB_COMPS[i.id] = lazy(i.loader, i.label);
  }
}

function hubUrl(groupId: string, itemId: string): string {
  return `/dashboard/hub?g=${encodeURIComponent(groupId)}&t=${encodeURIComponent(itemId)}`;
}

function findItem(groupId: string | null, itemId: string | null): { group: HubGroup; item: HubItem } | null {
  const group = HUB_GROUPS.find((g) => g.id === groupId) ?? HUB_GROUPS.find((g) => g.id === DEFAULT_GROUP);
  if (!group) return null;
  const item = group.items.find((i) => i.id === itemId) ?? group.items[0];
  return item ? { group, item } : null;
}

/* سكيلتون موحد لكل التابات */
function HubShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen pb-24" dir="rtl" style={{ background: "var(--app-bg)" }}>
      <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6">{children}</div>
    </main>
  );
}

function HubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const current = findItem(searchParams.get("g"), searchParams.get("t"));

  const go = useCallback(
    (groupId: string, itemId: string) => {
      router.replace(hubUrl(groupId, itemId), { scroll: false });
    },
    [router],
  );

  if (!current) return null;
  const { group, item } = current;
  const activeGroupId = group.id;
  const ActiveComp = item.loader ? HUB_COMPS[item.id] : null;

  return (
    <>
      {/* الترويسة */}
      <header className="mb-5">
        <nav aria-label="مسار التنقل" className="mb-3 flex items-center gap-2 text-xs" style={{ color: "var(--muted)" }}>
          <Link href="/dashboard" className="hover:underline" style={{ color: "var(--muted)" }}>
            الرئيسية
          </Link>
          <span aria-hidden>/</span>
          <span style={{ color: "var(--text)", fontWeight: 700 }}>المركز الموحد</span>
        </nav>
        <h1 className="text-[22px] font-black tracking-tight sm:text-[26px]" style={{ color: "var(--text)" }}>
          المركز الموحد
        </h1>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          كل صفحات منصتك في مكان واحد — اختار التاب اللي نفسك فيه.
        </p>
      </header>

      {/* تابات المجموعات */}
      <div role="tablist" aria-label="مجموعات المركز" className="flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1" style={{ scrollbarWidth: "thin" }}>
        {HUB_GROUPS.map((g) => {
          const active = g.id === activeGroupId;
          return (
            <button
              key={g.id}
              role="tab"
              aria-selected={active}
              onClick={() => go(g.id, g.items[0].id)}
              className="shrink-0 rounded-full px-4 py-2 text-sm font-bold transition whitespace-nowrap"
              style={{
                background: active ? "var(--accent)" : "var(--card-primary)",
                color: active ? "var(--on-accent)" : "var(--text)",
                border: "1px solid var(--rule)",
                boxShadow: active ? "0 4px 14px color-mix(in srgb, var(--accent) 30%, transparent)" : "none",
              }}
            >
              {g.label}
              <span className="hidden sm:inline text-[10px] font-mono opacity-60 mr-1.5" dir="ltr">{g.latin}</span>
            </button>
          );
        })}
      </div>

      {/* تابات الصفحات داخل المجموعة */}
      <div role="tablist" aria-label={`صفحات ${group.label}`} className="mt-3 flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1 border-b" style={{ borderColor: "var(--rule)", scrollbarWidth: "thin" }}>
        {group.items.map((i) => {
          const active = i.id === item.id;
          return (
            <button
              key={i.id}
              role="tab"
              aria-selected={active}
              onClick={() => go(group.id, i.id)}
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

      {/* وصف التاب النشط */}
      {item.hint && (
        <p className="mt-3 text-xs" style={{ color: "var(--muted)" }}>
          {item.hint}
        </p>
      )}

      {/* المحتوى */}
      <section className="mt-4 rounded-2xl border p-4 sm:p-5" style={{ background: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 28px var(--shade)" }} role="tabpanel">
        {ActiveComp ? (
          <ActiveComp />
        ) : item.href ? (
          <LinkOut href={item.href} label={item.label} />
        ) : null}
      </section>
    </>
  );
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

export default function HubPage() {
  return (
    <HubShell>
      <HubEmbedContext.Provider value={true}>
        <Suspense fallback={<div className="h-64 rounded-2xl bg-[var(--rule)] animate-pulse" aria-hidden />}>
          <HubContent />
        </Suspense>
      </HubEmbedContext.Provider>
    </HubShell>
  );
}
