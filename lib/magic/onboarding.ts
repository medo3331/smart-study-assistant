// lib/magic/onboarding.ts
//
// 🧭 المرحلة 5 — «ابدأ صح»: خطوات الطالب الأولى في الموقع (نمط Duolingo).
//    كل خطوة بتتحدد تلقائيًا من بيانات حقيقية (خطة؟ مهام؟ مذاكرة النهاردة؟)
//    أو بضغطة (تجربة امتحان/أدوات) — والمكافأة روتين يومي واضح.
//    Pure بدون AI ⇒ بدون خصم Credits وقابل للاختبار مباشرة.

export interface OnboardingSnapshot {
  /** فيه خطة مذاكرة نشطة؟ */
  hasPlan: boolean;
  /** فيه أي مهام في المخطط (حتى المنجزة)؟ */
  hasAnyTasks: boolean;
  /** ذاكر النهاردة (last_study_day = اليوم)؟ */
  studiedToday: boolean;
  streak: number;
}

export interface OnboardingStep {
  id: string;
  title: string;
  body: string;
  href: string;
  cta: string;
  /** بيتحدد من الداتا تلقائيًا — مش محتاج تفاعل */
  auto: boolean;
  done: boolean;
}

/** الخطوات اللي بتخلص بضغطة (تجربة/استكشاف) — بتتحفظ محليًا على الجهاز. */
export const ONBOARDING_MANUAL_IDS = ["exam", "tools"] as const;

export const ONBOARDING_TOTAL_STEPS = 5;

export function buildOnboardingSteps(
  snap: OnboardingSnapshot,
  manualDone: readonly string[] = []
): OnboardingStep[] {
  const done = new Set(manualDone);
  return [
    {
      id: "plan",
      title: "اعمل خطة مذاكرة",
      body: "قول لماجيك تاريخ امتحانك وهو هيقسّم لك المذاكرة يوم بيوم.",
      href: "/dashboard/planner",
      cta: "يلا نعملها",
      auto: true,
      done: snap.hasPlan,
    },
    {
      id: "task",
      title: "سجّل أول مهمة",
      body: "مهمة واحدة صغيرة النهاردة أحسن من قايمة طويلة متعملش.",
      href: "/dashboard/planner",
      cta: "سجّلها في المخطط",
      auto: true,
      done: snap.hasAnyTasks,
    },
    {
      id: "exam",
      title: "اختبر نفسك في امتحان سريع",
      body: "افتح ماجيك وقول «اختبرني» — 5 أسئلة يصححها لك فورًا.",
      href: "/chat",
      cta: "جرب الآن",
      auto: false,
      done: done.has("exam"),
    },
    {
      id: "tools",
      title: "اكتشف أدوات الموقع",
      body: "ملخصات، عروض PowerPoint، ملفات، ومحاضرات — كلها في مكانك.",
      href: "/dashboard/workspace",
      cta: "دوّر عليها",
      auto: false,
      done: done.has("tools"),
    },
    {
      id: "study",
      title: "ذاكر النهاردة وكمّل سلسلتك 🔥",
      body: snap.studiedToday
        ? "النهاردة خلصت! بسلسلة قوية مستمرة."
        : "10 دقايق مذاكرة النهاردة تكفي تحافظ على سلسلتك.",
      href: "/dashboard/planner",
      cta: "افتح خطتي",
      auto: true,
      done: snap.studiedToday,
    },
  ];
}

/** أول خطوة لسه متعملتش — دي اللي بنقترحها على الطالب. */
export function nextOnboardingStep(steps: readonly OnboardingStep[]): OnboardingStep | null {
  return steps.find((s) => !s.done) ?? null;
}

/** عدد الخطوات المكتملة (لشريط التقدم). */
export function onboardingProgress(steps: readonly OnboardingStep[]): number {
  return steps.filter((s) => s.done).length;
}
