"use client";

import { Suspense, useCallback, type ComponentType } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { HubEmbedContext } from "../components/HubEmbedContext";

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

interface HubItem {
  id: string;
  label: string;
  latin: string;
  /** تاب مدموج — مكوّن حقيقي بيتحمّل كسولًا */
  loader?: HubLoader;
  /** تاب لينك — صفحة سيرفرة حقيقية بتتفتح كمسار مستقل */
  href?: string;
  /** وصف قصير يظهر تحت اسم التاب النشط */
  hint?: string;
}

interface HubGroup {
  id: string;
  label: string;
  latin: string;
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
   خريطة التابات — نفس بنود NAV_GROUPS القديمة مرتبة في مجموعات.
   «ملفاتي» اندمجت في مساحة العمل (تاب الملفات جواها) — فمفيش تاب ليها.
--------------------------------------------------------------------------- */
const HUB_GROUPS: HubGroup[] = [
  {
    id: "learning",
    label: "التعلّم",
    latin: "Learning",
    items: [
      { id: "courses", label: "المواد", latin: "Subjects", loader: () => import("@/app/dashboard/courses/page").then((m) => m.default as ComponentType), hint: "موادك وخططك الدراسية" },
      { id: "lessons", label: "الدروس", latin: "Lessons", loader: () => import("@/app/lessons/page").then((m) => m.default as ComponentType), hint: "دروسك ومحادثاتك المحفوظة" },
      { id: "workspace", label: "مساحة العمل", latin: "Workspace", loader: () => import("@/app/dashboard/workspace/page").then((m) => m.default as ComponentType), hint: "مساحة العمل والملفات (ملفاتي مدموجة هنا)" },
      { id: "exams", label: "بنك الامتحانات", latin: "Past Exams", href: "/exams", hint: "مولّد الامتحانات + البنك الرسمي" },
      { id: "lectures", label: "التسجيلات الصوتية", latin: "Audio Lectures", href: "/lectures", hint: "محاضراتك وتفريغاتها" },
      { id: "final-survival", label: "زنقة الفاينل", latin: "Final Survival", href: "/final-survival", hint: "خطة الإنقاذ قبل الامتحانات" },
      { id: "slides", label: "العروض", latin: "Slides", loader: () => import("@/app/dashboard/slides/page").then((m) => m.default as ComponentType), hint: "عروض مولّدة بالذكاء الاصطناعي" },
    ],
  },
  {
    id: "ai",
    label: "مساحة الذكاء",
    latin: "AI Space",
    items: [
      { id: "ai_chat", label: "المعلم الشخصي", latin: "AI Mentor", loader: () => import("@/components/unified-ai/UnifiedChat").then((m) => m.UnifiedChat as ComponentType), hint: "الشات الموحد — اسأل عن أي حاجة في مذاكرتك" },
      { id: "create", label: "استوديو ماجيكلي", latin: "Magic Studio", loader: () => import("@/components/ai/AiStudioTabs").then((m) => m.AiStudioTabs as ComponentType), hint: "خطط مذاكرة، ملخصات، فلاش كاردز" },
    ],
  },
  {
    id: "planning",
    label: "التخطيط",
    latin: "Planning",
    items: [
      { id: "planner", label: "المخطط", latin: "Planner", loader: () => import("@/app/dashboard/planner/page").then((m) => m.default as ComponentType), hint: "جدولك الأسبوعي" },
      { id: "missions", label: "المهام اليومية", latin: "Daily Missions", loader: () => import("@/app/missions/page").then((m) => m.default as ComponentType), hint: "مهامك وتحدياتك" },
      { id: "notebook", label: "النوتة", latin: "Notes", loader: () => import("@/components/notes/NotesLibrary").then((m) => m.default as ComponentType), hint: "نوتاتك بخط اليد — محفوظة على جهازك" },
      { id: "tracks", label: "التريكز", latin: "Tracks", loader: () => import("@/app/dashboard/tracks/page").then((m) => m.default as ComponentType), hint: "المكتبة الصوتية ومؤقت المذاكرة" },
      { id: "worship", label: "عباداتي", latin: "Worship Center", loader: () => import("@/app/worship/page").then((m) => m.default as ComponentType), hint: "مواقيت الصلاة والأذكار والقرآن" },
    ],
  },
  {
    id: "progress",
    label: "تقدمي",
    latin: "Progress",
    items: [
      { id: "progress", label: "التقدم", latin: "Progress", loader: () => import("@/app/dashboard/progress/page").then((m) => m.default as ComponentType), hint: "تقدمك وتحليلاتك بالتفصيل" },
      { id: "achievements", label: "الإنجازات", latin: "Achievements", loader: () => import("@/app/dashboard/achievements/page").then((m) => m.default as ComponentType), hint: "أوسمتك وسجل إنجازاتك" },
      { id: "inventory", label: "المخزن", latin: "Inventory", loader: () => import("@/app/inventory/page").then((m) => m.default as ComponentType), hint: "أغراضك وصناديقك" },
    ],
  },
  {
    id: "community",
    label: "المجتمع",
    latin: "Community",
    items: [
      { id: "community", label: "المجتمع", latin: "Community", loader: () => import("@/app/community/page").then((m) => m.default as ComponentType), hint: "زمايلك ومجموعاتك" },
      { id: "inbox", label: "الرسائل", latin: "Inbox", loader: () => import("@/components/messaging/InboxClient").then((m) => m.default as ComponentType), hint: "دردشة + طلبات مراسلة + الدعم" },
      { id: "referrals", label: "دعوات", latin: "Invites", loader: () => import("@/app/dashboard/referrals/page").then((m) => m.default as ComponentType), hint: "ادعو صديقك واكسب 10 كريديت" },
      { id: "shop", label: "المتجر", latin: "Shop", loader: () => import("@/app/shop/page").then((m) => m.default as ComponentType), hint: "اشحن كوينز وكريدت" },
      { id: "games", label: "الألعاب", latin: "Arcade", loader: () => import("@/app/games/page").then((m) => m.default as ComponentType), hint: "استراحة بين المذاكرة" },
      { id: "rewards", label: "المكافآت", latin: "Rewards", loader: () => import("@/app/rewards/page").then((m) => m.default as ComponentType), hint: "سجل كوينزك" },
    ],
  },
  {
    id: "balance",
    label: "الباقة والرصيد",
    latin: "Balance",
    items: [
      { id: "balance", label: "الرصيد", latin: "Balance", loader: () => import("@/app/dashboard/balance/page").then((m) => m.default as ComponentType), hint: "كريدتك وباقتك واستهلاكك" },
      { id: "pricing", label: "الباقات", latin: "Pricing", href: "/pricing", hint: "قارن الباقات واشترك" },
      { id: "plans", label: "خطط التذاكر", latin: "Plans", href: "/plans", hint: "خطط الامتحانات" },
    ],
  },
  {
    id: "account",
    label: "حسابي",
    latin: "Account",
    items: [
      { id: "profile", label: "الملف الشخصي", latin: "Profile", loader: () => import("@/app/dashboard/profile/page").then((m) => m.default as ComponentType), hint: "بياناتك وهويتك وQR" },
      { id: "settings", label: "الإعدادات", latin: "Settings", loader: () => import("@/app/dashboard/settings/page").then((m) => m.default as ComponentType), hint: "تخصيص المنصة" },
      { id: "career", label: "المسار المهني", latin: "Career", loader: () => import("@/app/dashboard/career/page").then((m) => m.default as ComponentType), hint: "استكشف تخصصات الجامعات" },
    ],
  },
];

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
