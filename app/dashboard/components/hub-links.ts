/* ==========================================================================
   هيكل أقسام التنقل — المصدر الوحيد للمجموعات والصفحات

   بيتقري من:
   • app/dashboard/hub/page.tsx — المركز الموحد (الدراسة والخدمات)
   • app/dashboard/lounge/page.tsx — المجتمع والترفيه (مفصول عن المركز)
   • app/dashboard/components/HubCard.tsx — كرت الداشبورد
   • nav-config.ts — القايمة الجانبية

   🏷️ كل بند عليه تصنيف خدمة (service) — الفلتر في صفحة التابات
   بيستخدمه عشان يعرض الصفحات حسب الفئة اللي بتقدمها.
   ========================================================================== */

export interface HubLinkItem {
  id: string;
  label: string;
  latin: string;
  /** 🏷️ تصنيف الخدمة — بيغذي فلتر الفئات في صفحة التابات */
  service?: string;
  /** صفحة سيرفرة بتتفتح كمسار مستقل (مش تاب مدموج) */
  href?: string;
}

export interface HubLinkGroup {
  id: string;
  label: string;
  latin: string;
  items: HubLinkItem[];
}

/* ---------------------------------------------------------------------------
   📚 المركز الموحد — الدراسة والخدمات الأساسية بس.
   المجتمع والترفيه والباقة اتفصلوا عنه (شوف تحت).
--------------------------------------------------------------------------- */
export const HUB_CORE_GROUPS: HubLinkGroup[] = [
  {
    id: "learning",
    label: "التعلّم",
    latin: "Learning",
    items: [
      { id: "courses", label: "المواد", latin: "Subjects", service: "مذاكرة" },
      { id: "lessons", label: "الدروس", latin: "Lessons", service: "مذاكرة" },
      { id: "workspace", label: "مساحة العمل", latin: "Workspace", service: "مذاكرة" },
      { id: "exams", label: "بنك الامتحانات", latin: "Past Exams", href: "/exams", service: "امتحانات" },
      { id: "lectures", label: "التسجيلات الصوتية", latin: "Audio Lectures", href: "/lectures", service: "مذاكرة" },
      { id: "final-survival", label: "زنقة الفاينل", latin: "Final Survival", href: "/final-survival", service: "امتحانات" },
      { id: "slides", label: "العروض", latin: "Slides", service: "مذاكرة" },
    ],
  },
  {
    id: "ai",
    label: "مساحة الذكاء",
    latin: "AI Space",
    items: [
      { id: "ai_chat", label: "المعلم الشخصي", latin: "AI Mentor", service: "ذكاء اصطناعي" },
      { id: "create", label: "استوديو ماجيكلي", latin: "Magic Studio", service: "ذكاء اصطناعي" },
    ],
  },
  {
    id: "planning",
    label: "التخطيط",
    latin: "Planning",
    items: [
      { id: "planner", label: "المخطط", latin: "Planner", service: "تنظيم" },
      { id: "missions", label: "المهام اليومية", latin: "Daily Missions", service: "تنظيم" },
      { id: "notebook", label: "النوتة", latin: "Notes", service: "تنظيم" },
      { id: "tracks", label: "التريكز", latin: "Tracks", service: "تنظيم" },
      { id: "worship", label: "عباداتي", latin: "Worship Center", service: "عبادات" },
    ],
  },
  {
    id: "progress",
    label: "تقدمي",
    latin: "Progress",
    items: [
      { id: "progress", label: "التقدم", latin: "Progress", service: "متابعة" },
      { id: "achievements", label: "الإنجازات", latin: "Achievements", service: "متابعة" },
    ],
  },
  {
    id: "account",
    label: "حسابي",
    latin: "Account",
    items: [
      { id: "profile", label: "الملف الشخصي", latin: "Profile", service: "حسابي" },
      { id: "settings", label: "الإعدادات", latin: "Settings", service: "حسابي" },
      { id: "career", label: "المسار المهني", latin: "Career", service: "حسابي" },
    ],
  },
];

/* ---------------------------------------------------------------------------
   🎮 المجتمع والترفيه — مفصول عن المركز الموحد (صفحة /dashboard/lounge)
--------------------------------------------------------------------------- */
export const HUB_LOUNGE_GROUPS: HubLinkGroup[] = [
  {
    id: "community",
    label: "المجتمع والترفيه",
    latin: "Community & Fun",
    items: [
      { id: "community", label: "المجتمع", latin: "Community", service: "مجتمع" },
      { id: "inbox", label: "الرسائل", latin: "Inbox", service: "مجتمع" },
      { id: "referrals", label: "الإحالات", latin: "Referrals", service: "مكافآت" },
      { id: "games", label: "الألعاب", latin: "Arcade", service: "ترفيه" },
      { id: "rewards", label: "المكافآت", latin: "Rewards", service: "مكافآت" },
      { id: "shop", label: "المتجر", latin: "Shop", service: "شراء" },
      { id: "inventory", label: "المخزن", latin: "Inventory", service: "ترفيه" },
    ],
  },
];

/* ---------------------------------------------------------------------------
   💎 الباقة والرصيد — جزء مستقل (لينكات مباشرة من غير تابات)
--------------------------------------------------------------------------- */
export const BILLING_LINKS: HubLinkItem[] = [
  { id: "balance", label: "الرصيد والكريدت", latin: "Balance", href: "/dashboard/balance", service: "رصيد" },
  { id: "pricing", label: "الباقات والاشتراكات", latin: "Pricing", href: "/pricing", service: "اشتراكات" },
  { id: "plans", label: "خطط التذاكر", latin: "Exam Plans", href: "/plans", service: "اشتراكات" },
];

/** رابط تاب بند في صفحة التابات */
export function hubTabHref(basePath: string, groupId: string, itemId: string): string {
  return `${basePath}?g=${encodeURIComponent(groupId)}&t=${encodeURIComponent(itemId)}`;
}
