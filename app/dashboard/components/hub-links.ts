/* ==========================================================================
   هيكل المركز الموحد — المصدر الوحيد لمجموعات وصفحات /dashboard/hub

   بيتقري من مكانين:
   • app/dashboard/hub/page.tsx — بيربط كل بند بلودر مكوّنه (التابات)
   • app/dashboard/components/HubCard.tsx — كرت الداشبورد وشريط الصفحات
   ========================================================================== */

export interface HubLinkItem {
  id: string;
  label: string;
  latin: string;
  /** صفحة سيرفرة بتتفتح كمسار مستقل (مش تاب مدموج) */
  href?: string;
}

export interface HubLinkGroup {
  id: string;
  label: string;
  latin: string;
  items: HubLinkItem[];
}

export const HUB_LINK_GROUPS: HubLinkGroup[] = [
  {
    id: "learning",
    label: "التعلّم",
    latin: "Learning",
    items: [
      { id: "courses", label: "المواد", latin: "Subjects" },
      { id: "lessons", label: "الدروس", latin: "Lessons" },
      { id: "workspace", label: "مساحة العمل", latin: "Workspace" },
      { id: "exams", label: "بنك الامتحانات", latin: "Past Exams", href: "/exams" },
      { id: "lectures", label: "التسجيلات الصوتية", latin: "Audio Lectures", href: "/lectures" },
      { id: "final-survival", label: "زنقة الفاينل", latin: "Final Survival", href: "/final-survival" },
      { id: "slides", label: "العروض", latin: "Slides" },
    ],
  },
  {
    id: "ai",
    label: "مساحة الذكاء",
    latin: "AI Space",
    items: [
      { id: "ai_chat", label: "المعلم الشخصي", latin: "AI Mentor" },
      { id: "create", label: "استوديو ماجيكلي", latin: "Magic Studio" },
    ],
  },
  {
    id: "planning",
    label: "التخطيط",
    latin: "Planning",
    items: [
      { id: "planner", label: "المخطط", latin: "Planner" },
      { id: "missions", label: "المهام اليومية", latin: "Daily Missions" },
      { id: "notebook", label: "النوتة", latin: "Notes" },
      { id: "tracks", label: "التريكز", latin: "Tracks" },
      { id: "worship", label: "عباداتي", latin: "Worship Center" },
    ],
  },
  {
    id: "progress",
    label: "تقدمي",
    latin: "Progress",
    items: [
      { id: "progress", label: "التقدم", latin: "Progress" },
      { id: "achievements", label: "الإنجازات", latin: "Achievements" },
      { id: "inventory", label: "المخزن", latin: "Inventory" },
    ],
  },
  {
    id: "community",
    label: "المجتمع",
    latin: "Community",
    items: [
      { id: "community", label: "المجتمع", latin: "Community" },
      { id: "inbox", label: "الرسائل", latin: "Inbox" },
      { id: "referrals", label: "الإحالات", latin: "Referrals" },
      { id: "shop", label: "المتجر", latin: "Shop" },
      { id: "games", label: "الألعاب", latin: "Arcade" },
      { id: "rewards", label: "المكافآت", latin: "Rewards" },
    ],
  },
  {
    id: "balance",
    label: "الباقة والرصيد",
    latin: "Balance",
    items: [
      { id: "balance", label: "الرصيد", latin: "Balance" },
      { id: "pricing", label: "الباقات", latin: "Pricing", href: "/pricing" },
      { id: "plans", label: "خطط التذاكر", latin: "Plans", href: "/plans" },
    ],
  },
  {
    id: "account",
    label: "حسابي",
    latin: "Account",
    items: [
      { id: "profile", label: "الملف الشخصي", latin: "Profile" },
      { id: "settings", label: "الإعدادات", latin: "Settings" },
      { id: "career", label: "المسار المهني", latin: "Career" },
    ],
  },
];

/** رابط تاب بند في المركز */
export function hubTabHref(groupId: string, itemId: string): string {
  return `/dashboard/hub?g=${encodeURIComponent(groupId)}&t=${encodeURIComponent(itemId)}`;
}
