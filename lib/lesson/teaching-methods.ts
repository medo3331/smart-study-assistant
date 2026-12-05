// lib/lesson/teaching-methods.ts
//
// ✨ طرق الشرح التفاعلية (المرحلة 3 — Magic Teaching Methods) — العقود النقية.
//
// المبدأ: كل طريقة لها suitableFor (بروفايلات مناسبة) — **الطريقة المش
// مناسبة للمادة متتعرضش**: القائمة بتترشّح محليًا حسب بروفايل الدرس
// (detectTeachingProfile — المرحلة 2) بدون أي نداء.
//
// الموجود يظل (مبسط/تفصيلي/أمثلة/Quiz/Mind Map/Flashcards/مقارنة) — ده
// كتالوج موحّد بيحدد الترتيب والظهور، والتنفيذ في أدوات المذاكرة/Labs.
//
// الملف **نقّي** (pure) — قابل للاختبار مباشرة.

import type { TeachingProfile } from "@/lib/lesson/teaching-profile";

export type TeachingMethodId =
  | "matching"      // 🔗 اربط المصطلح بالتعريف
  | "guided-lab"    // 🤝 حل معايا (خطوة بخطوة في Labs)
  | "quiz-me"       // 🎤 اسألني أسئلة (وضع المدرّس في المساعد)
  | "weak-quiz"     // 🎯 اختبر نقاط ضعفي (كويز مركز على weaknesses)
  | "draw-explain"  // 📐 اشرح بالرسم (Mind Map + مخطط نصي)
  | "flashcards"    // 🃏 كروت المراجعة (موجود)
  | "mindmap"       // 🗺️ خريطة المفاهيم (موجود)
  | "compare";      // ⚖️ قارن بين مفهومين (موجود)

export type TeachingMethod = {
  id: TeachingMethodId;
  label: string;
  icon: string;
  hint: string;
  /** البروفايلات المناسبة — "all" = كل المواد. الطريقة برا القائمة بتتخفى. */
  suitableFor: "all" | readonly TeachingProfile[];
};

export const TEACHING_METHODS: readonly TeachingMethod[] = [
  {
    id: "guided-lab",
    label: "حل معايا",
    icon: "🤝",
    hint: "Magic يوجّهك خطوة بخطوة — يقول الخطوة الجاية بس ويصحح بعد محاولتك",
    suitableFor: ["math", "engineering", "cs"],
  },
  {
    id: "matching",
    label: "اربط المصطلح",
    icon: "🔗",
    hint: "اربط كل مصطلح بتعريفه — من شرح الدرس",
    suitableFor: "all",
  },
  {
    id: "quiz-me",
    label: "اسألني أسئلة",
    icon: "🎤",
    hint: "Magic يبقى مدرّس: يسألك ويتابع إجاباتك خطوة خطوة",
    suitableFor: "all",
  },
  {
    id: "weak-quiz",
    label: "اختبر نقاط ضعفي",
    icon: "🎯",
    hint: "كويز مركّز على اللي غلطت فيه قبل كده",
    suitableFor: "all",
  },
  {
    id: "draw-explain",
    label: "اشرح بالرسم",
    icon: "📐",
    hint: "خريطة مفاهيم + مخطط نصي من Magic لما المحتوى يناسب",
    suitableFor: ["humanities", "medical"],
  },
  {
    id: "flashcards",
    label: "كروت المراجعة",
    icon: "🃏",
    hint: "كروت سؤال وجواب من الشرح",
    suitableFor: "all",
  },
  {
    id: "mindmap",
    label: "خريطة المفاهيم",
    icon: "🗺️",
    hint: "الدرس كخريطة من الشرح",
    suitableFor: "all",
  },
  {
    id: "compare",
    label: "قارن بين مفهومين",
    icon: "⚖️",
    hint: "جدول تشابه واختلاف",
    suitableFor: "all",
  },
];

/**
 * methodsForProfile — ترشيح محلي للقائمة: طرق البروفايل أولًا (بالترتيب
 * المعتمد)، ثم طرق «كل المواد». الطريقة المنتمية لبروفايلات تانية بتتخفى.
 */
export function methodsForProfile(profile: TeachingProfile): TeachingMethod[] {
  return TEACHING_METHODS.filter(
    (method) => method.suitableFor === "all" || (method.suitableFor as readonly TeachingProfile[]).includes(profile)
  );
}

/** هل الطريقة ظاهرة للبروفايل ده؟ */
export function isMethodSuitable(methodId: TeachingMethodId, profile: TeachingProfile): boolean {
  const method = TEACHING_METHODS.find((m) => m.id === methodId);
  if (!method) return false;
  return method.suitableFor === "all" || (method.suitableFor as readonly TeachingProfile[]).includes(profile);
}

/** سطر وضع «اسألني أسئلة» في سياق المساعد — Magic يبقى مدرّس. */
export const QUIZ_ME_TUTOR_LINE =
  "🎤 وضع «اسألني أسئلة» مفعّل: إنت مدرّس دلوقتي — اسأل الطالب **سؤال واحد بس في كل رد** " +
  "عن درسه، تدرّج من السهل للصعب، واستنى إجابته قبل السؤال اللي بعده. " +
  "لما يجاوب: صحّح إجابته بوضوح (إيه الصح وإيه الناقص)، ولو غلط اشرح الفكرة بطريقة أبسط ثم اسأل سؤال متابعة " +
  "يتأكد إنه فهم. ممنوع تحل له كامل الموضوع دفعة واحدة — المطلوب حوار تدريجي زي المدرّس في المراجعة.";
