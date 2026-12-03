// lib/lesson/source-mode.ts
//
// 📄🌐🔗 أوضاع مصدر الإجابة في مساعد Magic (المرحلة 2 — قرار المستخدم):
// «من محاضرتي / مصادر خارجية / اربط الاثنين» — selector في المساعد، وسطر
// تعليمات صريح في السياق: الأولوية للمصدر + إظهار مرجع الشريحة + التنبيه
// الصريح للمعلومات من خارج المحاضرة + ممنوع اختلاق محتوى.
//
// الملف **نقّي** (pure) — قابل للاختبار مباشرة.

export const SOURCE_MODES = ["material", "external", "both"] as const;
export type SourceMode = (typeof SOURCE_MODES)[number];

export function isSourceMode(value: unknown): value is SourceMode {
  return typeof value === "string" && (SOURCE_MODES as readonly string[]).includes(value);
}

/** الاسم المعروض — أزرار الـ selector في مساعد Magic. */
export const SOURCE_MODE_LABELS: Record<SourceMode, string> = {
  material: "من محاضرتي 📄",
  external: "مصادر خارجية 🌐",
  both: "اربط الاثنين 🔗",
};

/** سطر التعليمات في سياق المساعد لكل وضع — صريح وقابل للاختبار. */
const SOURCE_MODE_LINES: Record<SourceMode, string> = {
  material:
    "مصدر الإجابة المطلوب: من محاضرتي 📄 — الإجابة من مادة الدرس/الشرح المخزّن أولًا مع ذكر مرجع الشريحة/الصفحة عند الاستشهاد. " +
    "أي معلومة من خارج المحاضرة توسمها صراحة بعبارة: «دي معلومة إضافية من خارج محاضرتك». " +
    "ممنوع تمامًا اختلاق محتوى لو المادة غير قابلة للقراءة أو غير متاحة — قول للطالب بوضوح إن المعلومة مش موجودة في مصدره.",
  external:
    "مصدر الإجابة المطلوب: مصادر خارجية 🌐 — وسّع بمعرفتك العامة خارج المحاضرة، " +
    "وضّح للطالب في أول الإجابة إنها من مصادر خارجية مش من محاضرته، وممنوع نسب أي معلومة لمحاضرته.",
  both:
    "مصدر الإجابة المطلوب: اربط الاثنين 🔗 — الأولوية لمحاضرة الطالب (مع مرجع الشريحة/الصفحة)، " +
    "والإثراء من مصادر خارجية بتتوسم صراحة: «دي معلومة إضافية من خارج محاضرتك». ممنوع اختلاق محتوى غير موجود.",
};

/** سطر التعليمات الجاهز للحقن في tutorContext — null للقيمة التالفة (بصدق). */
export function sourceModeLine(mode: SourceMode | null | undefined): string | null {
  if (!isSourceMode(mode)) return null;
  return SOURCE_MODE_LINES[mode];
}

/** مفتاح localStorage لكل درس — الحالة تعيش بين الجلسات. */
export function sourceModeStorageKey(dayId: string): string {
  return `lesson-source-mode:${dayId}`;
}
