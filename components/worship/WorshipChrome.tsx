"use client";

import { useMemo, createContext, useContext } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { cn } from "@/lib/cn";
// المشغّل العائم (QuranAudioPlayer) اتنقل لـ app/layout.tsx جوّه
// QuranAudioProvider — عشان يفضل ظاهر وبيتحكّم في الصوت في كل التطبيق
// مش صفحات العبادات بس.
import { WorshipReminders } from "@/components/worship/WorshipReminders";
import { RewardToast, useRewardToast, type RewardToastState } from "./RewardToast";
import {
  useWorshipData,
  type RealProfile,
  type UseWorshipDataReturn,
} from "@/hooks/useWorshipData";
import type { NavItem } from "@/lib/types";
import {
  Home,
  BookOpen,
  Landmark,
  Clock,
  Settings,
  MessageCircle,
  ScrollText,
  Users,
} from "lucide-react";

/* ==========================================================================
   هيكل مركز العبادات المشترك — بدل mockUser/mockNavItems في كل صفحة.

   • تنقّل واحد حقيقي: عبادتي / قرآن / أذكار / مواقيت الصلاة / الإعدادات.
   • المستخدم الحقيقي من جلسة Supabase — الاسم بيجي من البروفايل.
   • التوست بيترفع لكل الصفحات عبر context صغير عشان أي مكافأة مؤكدة تظهر.
   • شريط كوينز حقيقي في الشريط الجانبي (الرصيد جاي من الداتابيز).
   ========================================================================== */

/** عناصر التنقّل الحقيقية لمركز العبادات. */
export const WORSHIP_NAV_ITEMS: NavItem[] = [
  { label: "لوحة التحكم", href: "/dashboard", icon: Home },
  { label: "عباداتي", href: "/worship", icon: Landmark },
  { label: "القرآن", href: "/worship/quran", icon: BookOpen },
  { label: "الأذكار", href: "/worship/adhkar", icon: BookOpen },
  { label: "الأحاديث", href: "/worship/hadith", icon: ScrollText },
  { label: "قصص وتراث", href: "/worship/stories", icon: Users },
  { label: "اسأل واختبرني", href: "/worship/quiz", icon: MessageCircle },
  { label: "مواقيت الصلاة", href: "/worship/prayer-times", icon: Clock },
  { label: "الإعدادات", href: "/worship/settings", icon: Settings },
];

interface WorshipChromeProps {
  children: React.ReactNode;
  maxWidth?: string;
}

export function WorshipChrome({
  children,
  maxWidth = "max-w-5xl",
}: WorshipChromeProps) {
  const pathname = usePathname();
  const data = useWorshipData();

  const navItems = useMemo(
    () =>
      WORSHIP_NAV_ITEMS.map((item) => ({
        ...item,
        // الأب /worship نشط في كل صفحات العبادة الفرعية.
        active:
          item.href === pathname ||
          (item.href === "/worship" && ((pathname ?? "").startsWith("/worship") ?? false))
      })),
    [pathname],
  );

  return (
    <WorshipDataProvider data={data}>
      <div className="flex min-h-screen bg-[var(--bg)]">
        <WorshipSidebar
          items={navItems}
          profile={data.profile}
          authStatus={data.authStatus}
          coins={data.coinsBalance}
        />
        <main className="flex-1 px-4 py-6 md:px-6 md:py-8 pb-[calc(10rem+env(safe-area-inset-bottom,0.5rem))] md:pb-8">
          <div className={`mx-auto flex ${maxWidth} flex-col gap-4 sm:gap-6`}>
            {children}
          </div>
        </main>
        {/* 📱 شريط تنقّل سفلي للموبايل — الـ Sidebar مخفي تحت md فكانت
            صفحات العبادات مش قابلة للتنقّل بينها على الشاشات الصغيرة. */}
        <WorshipMobileNav items={navItems} />
        {/* ملاحظة: QuranAudioPlayer مش هنا — اتركّب على مستوى الـ root
            في app/layout.tsx عشان الصوت يفضل له كنترولز في أي صفحة. */}
      </div>
    </WorshipDataProvider>
  );
}

/* -------------------------------------------------------------------------- */
/* شريط التنقّل السفلي (موبايل بس) — pills قابلة للسحب أفقيًا                  */
/* -------------------------------------------------------------------------- */

function WorshipMobileNav({ items }: { items: NavItem[] }) {
  return (
    <nav
      aria-label="تنقّل العبادات"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[var(--surface-1)]/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom,0px)] md:hidden"
    >
      <div className="flex gap-1 overflow-x-auto px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={cn(
                "flex h-12 min-w-[4.5rem] flex-shrink-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-3 text-[11px] font-medium transition-colors",
                item.active
                  ? "bg-[var(--success)]/15 text-[var(--success-ink)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              )}
            >
              <Icon size={18} aria-hidden />
              <span className="whitespace-nowrap">{item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/* الشريط الجانبي بنفس تصميم Sidebar + رصيد كوينز حقيقي                        */
/* -------------------------------------------------------------------------- */

function WorshipSidebar({
  items,
  profile,
  authStatus,
  coins,
}: {
  items: NavItem[];
  profile: RealProfile | null;
  authStatus: UseWorshipDataReturn["authStatus"];
  coins: number;
}) {
  const name =
    authStatus === "loading"
      ? "جاري التحميل…"
      : !profile
        ? "زائر — سجّل للحفظ"
        : profile.name;

  return (
    <Sidebar
      items={items}
      user={{
        name,
        initials: profile?.initials ?? "؟",
      }}
      subtitle={
        profile?.isAnonymous
          ? "حساب زائر"
          : authStatus === "signed-in"
            ? "عضو Magicly"
            : undefined
      }
      footer={
        authStatus === "signed-in" ? (
          <Link
            href="/shop"
            className="flex items-center justify-between gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--accent)_20%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,transparent)] p-3 transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
            aria-label="الذهاب إلى المتجر"
          >
            <span className="text-sm font-bold text-[var(--accent-ink)]">
              🪙 <bdi>{coins}</bdi>
            </span>
            <span className="text-xs text-[var(--text-muted)]">المتجر</span>
          </Link>
        ) : null
      }
    />
  );
}

/* -------------------------------------------------------------------------- */
/* مشاركة حالة المكافآت والبيانات بين الصفحات والأجزاء                         */
/* -------------------------------------------------------------------------- */

interface WorshipRewardContextValue {
  toast: RewardToastState | null;
  showReward: (coins: number, label?: string) => void;
  clearReward: () => void;
}

const WorshipRewardContext = createContext<WorshipRewardContextValue>({
  toast: null,
  showReward: () => {},
  clearReward: () => {},
});

const WorshipDataContext = createContext<UseWorshipDataReturn | null>(null);

function WorshipDataProvider({
  data,
  children,
}: {
  data: UseWorshipDataReturn;
  children: React.ReactNode;
}) {
  const { reward, show, clear } = useRewardToast();

  const value = useMemo(
    () => ({ toast: reward, showReward: show, clearReward: clear }),
    [reward, show, clear],
  );

  const dataValue = useMemo(() => data, [data]);

  return (
    <WorshipDataContext.Provider value={dataValue}>
      <WorshipRewardContext.Provider value={value}>
        <RewardToast reward={reward} onDone={clear} />
        <WorshipReminders />
        {children}
      </WorshipRewardContext.Provider>
    </WorshipDataContext.Provider>
  );
}

/** حالة المكافأة المشتركة — للتوست بعد تأكيد السيرفر. */
export function useWorshipReward(): WorshipRewardContextValue {
  return useContext(WorshipRewardContext);
}

/** بيانات العبادة المشاركة — null خارج WorshipChrome. */
export function useSharedWorshipData(): UseWorshipDataReturn | null {
  return useContext(WorshipDataContext);
}
