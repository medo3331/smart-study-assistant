// lib/lesson/language.ts
//
// 🌐 لغة الشرح الواعية بلغة المادة — مطلب «الشرح مش بس للعربي».
//
// المبدأ: الموديل بيفهم نوع المادة قبل ما يشرح — لو المادة (التفريغ /
// الوصف / النص المصدري) إنجليزي، الشرح بيتولّد **بلغة المادة** افتراضيًا.
//
// السلسلة: source_material نصيًا (التفريغ في lesson_content.transcript هو
// المصدر الأغنى فعليًا) → description → topic. ملاحظة موثقة: جدول files
// مالوش نص مادة جاهز في مسار الدرس — المادة الفعلية المتاحة للتوليد هي
// التفريغ والوصف (نفس مصادر التوليد نفسها).
//
// الملف **نقّي** (pure): مافيش fetch ولا process.env — قابل للاختبار مباشرة.

/** لغة المادة المكتشفة / لغة الشرح المفعّلة. */
export type ContentLanguage = "ar" | "en";

/** اختيار المستخدم: تلقائي (نفس المادة) / عربي / إنجليزي. */
export type ExplanationLanguageChoice = "auto" | "ar" | "en";

export const EXPLANATION_LANGUAGE_CHOICES: readonly ExplanationLanguageChoice[] = ["auto", "ar", "en"];

export function isExplanationLanguageChoice(value: unknown): value is ExplanationLanguageChoice {
  return typeof value === "string" && (EXPLANATION_LANGUAGE_CHOICES as readonly string[]).includes(value);
}

export function isContentLanguage(value: unknown): value is ContentLanguage {
  return value === "ar" || value === "en";
}

/** الاسم المعروض لكل اختيار — للـ selector في تاب Learn. */
export const EXPLANATION_LANGUAGE_LABELS: Record<ExplanationLanguageChoice, string> = {
  auto: "نفس المادة",
  ar: "العربية",
  en: "English",
};

/** أقل عدد حروف لغوية عشان الكشف يبقى موثوق — أقل من كده ⇒ null بصدق. */
export const MIN_LANGUAGE_SAMPLE_LETTERS = 20;

/** نسبة الحروف العربية اللي فوقها النص عربي. */
const ARABIC_RATIO_THRESHOLD = 0.5;

const ARABIC_LETTER_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/g;

function countMatches(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

/**
 * detectContentLanguage — كشف بسيط ومختبر: نسبة الحروف العربية/اللاتينية.
 * بيرجّع null لو العينة أقصر من الحد (مفيش إشارة كافية — مش بنخمّن).
 */
export function detectContentLanguage(text: string | null | undefined): ContentLanguage | null {
  if (!text) return null;
  const arabic = countMatches(text, ARABIC_LETTER_RE);
  const latin = countMatches(text, LATIN_LETTER_RE);
  const total = arabic + latin;
  if (total < MIN_LANGUAGE_SAMPLE_LETTERS) return null;
  return arabic / total > ARABIC_RATIO_THRESHOLD ? "ar" : "en";
}

/**
 * resolveExplanationLanguage — الاختيار فوق الكشف:
 *   auto  ⇒ لغة المادة المكتشفة (ومفيش إشارة ⇒ عربي — لغة المنتج الافتراضية).
 *   ar/en ⇒ اختيار صريح بيتغلب على الكشف.
 */
export function resolveExplanationLanguage(
  choice: ExplanationLanguageChoice | null | undefined,
  detected: ContentLanguage | null
): ContentLanguage {
  if (choice === "ar" || choice === "en") return choice;
  return detected ?? "ar";
}

/** اسم اللغة بصيغة بشرية — للبرومبتات وسياق الـ Tutor. */
export const CONTENT_LANGUAGE_NAMES: Record<ContentLanguage, string> = {
  ar: "العربية",
  en: "الإنجليزية",
};

/**
 * explanationLanguageInstruction — تعليمة لغة صريحة تتضاف لبرومبتات التوليد
 * (الأوضاع الثلاثة + cited + الملخصات): نفس اللغة للشرح والمصطلحات.
 * الإنجليزي: الشرح كله إنجليزي — والمصطلحات التقنية تبقى إنجليزي طبعًا.
 * العربي: نفس القاعدة القديمة — عربي والمصطلحات التقنية بالإنجليزية.
 */
export function explanationLanguageInstruction(lang: ContentLanguage): string {
  if (lang === "en") {
    return (
      "⚠️ LANGUAGE RULE: The source material is in English — write the ENTIRE explanation in clear, simple English " +
      "(headings, sentences, examples, and summaries). Keep technical terms as they appear in the material. " +
      "Do NOT write any Arabic words in the output."
    );
  }
  return (
    "⚠️ قاعدة اللغة: اكتب الشرح كله بالعربية الفصحى المبسطة، مع الإبقاء على المصطلحات " +
    "التقنية والمعادلات والرموز بالإنجليزية زي ما هي متعارف عليها في المراجع العلمية."
  );
}

/**
 * tutorLanguageLine — سطر لغة الشرح في سياق الـ Tutor (عبر tutorContext —
 * بدون تعديل عقد السيرفر): المساعد يرد بنفس لغة الشرح المختارة.
 */
export function tutorLanguageLine(lang: ContentLanguage): string {
  return lang === "en"
    ? "لغة الشرح المختارة: English — رد بالإنجليزية على أسئلة الطالب عن هذا الدرس."
    : "لغة الشرح المختارة: العربية — رد بالعربية (مع المصطلحات التقنية بالإنجليزية).";
}
