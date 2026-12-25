// lib/lesson/teaching-profile.ts
//
// 🎓 محرك التخصيص التدريسي (Adaptive Teaching Engine — المرحلة 2).
//
// المبدأ المعتمد: الشرح Adaptive حسب **المادة + الموضوع + نوع المحتوى +
// احتياج الطالب** — مش اسم الكلية. طالب هندسة في مادة رياضيات ⇒ math
// profile لموضوع رياضي، و engineering profile لموضوع دوائر.
//
// ممنوع تخصصات شكلية: كل profile بتعليمات تدريس حقيقية (TEACHING_PROFILES)
// بتتترجم لتعليمات system فوق تعليمات اللغة الموجودة (systemPromptFor).
//
// الملف **نقّي** (pure): مافيش fetch ولا process.env — شغال سيرفر وكلاينت.

import { normalizeForMatch } from "@/lib/ai/lecture-intensive";
import type { ContentLanguage } from "@/lib/lesson/language";

/* ═══════════════════════════ أنواع المحتوى ═══════════════════════════ */

export const CONTENT_TYPES = [
  "equations",
  "code",
  "clinical",
  "narrative-dates",
  "diagrams-references",
  "plain",
] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

/** أقل عدد حروف لعينة محتوى موثوقة — أقل من كده ⇒ null بصدق (مش بنخمّن). */
export const MIN_CONTENT_SAMPLE_CHARS = 40;

/** إشارات معادلات: رموز رياضية + LaTeX + صيغ دالة. */
const MATH_SYMBOL_RE = /[=^√∫∑Σπ∆×÷±≤≥∂≠≈]/g;
const MATH_FORMULA_RE = /\\frac|\\sum|\\int|\\sqrt|\bf\s*\(|\bd\s*[a-z]\s*\/\s*d[a-z]|lim\s|\b(sin|cos|tan|log|ln)\s*\(/i;
/** إشارات كود: كلمات مفتاحية + بنى برمجية. */
const CODE_RE =
  /function\s+\w+|const\s+\w+\s*=|let\s+\w+|var\s+\w+|def\s+\w+|class\s+\w+|import\s+\w+|return\b|=>|#include|printf\(|console\.log|SELECT\s+.+\s+FROM|<\/\w+>|public\s+static\s+void/i;
const CODE_NOISE_RE = /[{};]|::|<\/?\w+>/g;
/** مصطلحات طبية: أعراض/تشخيص/علاج. */
const CLINICAL_RE =
  /\b(patient|diagnosis|symptom|syndrome|therapy|dosage|clinical|disease|tumor|infection|prognosis)\b|مريض|تشخيص|عرَض|أعراض|سريري|جرعة|علاج|ورم|عدوى|داء|فحص سريري|تشريح|وظائف الأعضاء|الدم|القلب|الرئة|هرمون|مناعي/g;
/** أحداث وتواريخ: قرون وسنوات وأحداث تاريخية. */
const NARRATIVE_DATE_RE =
  /\b(1[0-9]{3}|20[0-2][0-9])\b|\b(1[0-9]|[2-9])[0-9]{2}\s?(م\b|ق\.م\b)|عام\s+\d|الثورة|المعركة|الحرب|الخلافة|الدولة|السلطان|الملك|استقلال|معاهدة|ميلاد|النهضة|الاستعمار|الرشيد|الفلسفة اليونانية/g;
/** إشارات رسم/جدول/شكل في النص. */
const DIAGRAM_RE =
  /\b(figure|fig\.|table|chart|diagram|graph)\b|الشكل|الجدول|الرسم|كما في (ال)?(شكل|جدول|رسم)|الرسم البياني|المخطط|الخريطة الذهنية/g;

function countMatches(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

/**
 * detectContentType — تصنيف نوع المحتوى بعتبات واضحة.
 * بيرجّع null بصدق للنص القصير (أقل من MIN_CONTENT_SAMPLE_CHARS) — مفيش تخمين.
 * الأولوية: كود > معادلات > طبي > رسوم > تواريخ > نص عادي.
 */
export function detectContentType(text: string | null | undefined): ContentType | null {
  if (!text || text.trim().length < MIN_CONTENT_SAMPLE_CHARS) return null;
  const sample = text.slice(0, 4000);

  if (CODE_RE.test(sample) || countMatches(sample, CODE_NOISE_RE) >= 4) return "code";
  if (countMatches(sample, MATH_SYMBOL_RE) >= 4 || MATH_FORMULA_RE.test(sample)) return "equations";
  if (countMatches(sample, CLINICAL_RE) >= 2) return "clinical";
  if (countMatches(sample, DIAGRAM_RE) >= 2) return "diagrams-references";
  if (countMatches(sample, NARRATIVE_DATE_RE) >= 2) return "narrative-dates";
  return "plain";
}

/** الاسم المعروض لنوع المحتوى — للسياق والواجهة. */
export const CONTENT_TYPE_LABELS: Record<ContentType, string> = {
  equations: "معادلات ورموز رياضية",
  code: "كود وأوامر برمجية",
  clinical: "مصطلحات طبية وأعراض",
  "narrative-dates": "أحداث وتواريخ ونصوص",
  "diagrams-references": "إشارات رسوم وجداول",
  plain: "نص عادي",
};

/* ═══════════════════════════ بروفايلات التدريس ═══════════════════════════ */

export const TEACHING_PROFILE_IDS = ["medical", "engineering", "math", "cs", "humanities", "general"] as const;
export type TeachingProfile = (typeof TEACHING_PROFILE_IDS)[number];

export type TeachingProfileSpec = {
  /** الاسم المعروض — للسياق والواجهة. */
  label: string;
  /** تعليمات التدريس الحقيقية — بتترجم لتعليمات system (teachingSystemPrompt). */
  instructions: string[];
};

/** البروفايلات بتعليمات تدريس فعلية — ممنوع تخصص شكلي بدون تعليمات. */
export const TEACHING_PROFILES: Record<TeachingProfile, TeachingProfileSpec> = {
  medical: {
    label: "طبي",
    instructions: [
      "اربط كل تركيب تشريحي بوظيفته الفسيولوجية (البنية بتشرح الوظيفة والعكس).",
      "اشرح بسيناريو حالة سريرية واقعية (المريض بيقدم بإيه → إزاي بنفكر في التشخيص التفريقي).",
      "لما تقارن أمراض أو أدوية استخدم جدول مقارنة (التسمية / الآلية / الأعراض / العلاج).",
      "اكتب المصطلح الطبي بالإنجليزية بين قوسين عند أول ذكر، والتزم بالمصطلح الدقيق.",
    ],
  },
  engineering: {
    label: "هندسي",
    instructions: [
      "ابدأ من المبدأ الفيزيائي أو الفكرة الهندسية، ثم الاشتقاق خطوة بخطوة.",
      "في أي حساب: وحدات وأبعاد صحيحة إلزامية — صحّح الوحدة مع كل نتيجة ونبّه على أخطاء الوحدات الشائعة.",
      "اربط المعادلة بحالة استخدام عملية (دائرة/منظومة/مكوّن) واشرح معنى كل رمز قبل استخدامها.",
      "بيّن الافتراضات المبسّطة وأين تنهار (متى يصح النموذج ومتى لا يصح).",
    ],
  },
  math: {
    label: "رياضيات",
    instructions: [
      "ابدأ بالفكرة والحدس قبل القانون — «المعادلة دي بتحل إيه؟ وليه شكلها كده؟».",
      "علّل سبب كل خطوة في الحل — ممنوع قفزة بدون تبرير.",
      "قدّم مثالًا محلولًا بالكامل ثم مسألة مشابهة للطالب يحلها.",
      "اذكر الأخطاء الشائعة اللي الطلبة بيقعوا فيها في الموضوع ده وكيفية تجنبها.",
    ],
  },
  cs: {
    label: "برمجة",
    instructions: [
      "اشرح بالكود: مثال تنفيذ قصير يوضح الفكرة، ثم تحليل سطر بسطر للأسطر الحاسمة.",
      "لما تقارن حلولًا أو خوارزميات: جدول (التعقيد الزمني / المكاني / متى تستخدم كل واحدة).",
      "اربط المفهوم بسلوك فعلي (إيه اللي هيحصل لو شغّلنا الكود ده؟ ما هي المخرجات؟).",
      "اذكر المصيدات الشائعة (edge cases وbugs متكررة) في الموضوع.",
    ],
  },
  humanities: {
    label: "إنسانيات",
    instructions: [
      "ابدأ بالسياق: الزمان والمكان والظروف اللي أنتجت الفكرة أو الحدث.",
      "استشهد من النص الأصلي المطروح فقط — **ممنوع اختلاق اقتباسات**، ولو مفيش نص اذكر ده صراحة.",
      "حلّل ونقد: اعرض وجهات النظر ودوافع الفاعلين ونتائج الحدث أو حجج النص.",
      "اربط الحدث أو الفكرة بما قبلها وبعدها (سبب → حدث → أثر).",
    ],
  },
  general: {
    label: "عام",
    instructions: [
      "اشرح بتدرّج: الفكرة الأساسية أولًا ثم التفاصيل، وبأمثلة قريبة من واقع الطالب.",
      "وضّح المصطلحات الجديدة لحظة ظهورها الأول.",
    ],
  },
};

/** كلمات الموضوع/المادة لكل بروفايل — تتبني **بعد التطبيع** (ة→ه، ئ→ي…) عشان المطابقة تصح. */
function normalizedKeywordRe(words: string[]): RegExp {
  const pattern = words
    .map((w) =>
      normalizeForMatch(w)
        .split(" ")
        // (ال)? — التعريف العربي ما يكسرش المطابقة («الدواير الكهربيه» تطابق «دوائر كهرب»).
        .map((p) => `(?:ال)?${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)
        .join("\\s+")
    )
    .filter(Boolean)
    .join("|");
  return new RegExp(pattern, "i");
}

const PROFILE_KEYWORDS: Record<Exclude<TeachingProfile, "general">, RegExp> = {
  medical: normalizedKeywordRe([
    "طبي", "طب", "طبيه", "صيدله", "تمريض", "بيطري", "اسنان", "باطنه", "باطن", "تشريح", "فسيولوجي",
    "باثولوجي", "دواء", "جراحه", "مرض", "جلط", "قلب", "ورم", "مناعه", "anatomy", "physiology",
    "pathology", "pharmac", "medicine", "medical", "nursing", "dentist", "clinic",
  ]),
  cs: normalizedKeywordRe([
    "برمج", "حاسب", "كمبيوتر", "حاسوب", "علوم بيانات", "ذكاء اصطناعي", "خوارزم", "هياكل بيانات",
    "قواعد بيانات", "شبكات حاسب", "computer", "software", "algorithm", "programming",
    "data structure", "database", "machine learning", "code",
  ]),
  engineering: normalizedKeywordRe([
    "هندس", "هندسه", "دوائر كهرب", "دواير كهرب", "الكتروني", "اتصالات", "ميكانيكا", "حراري",
    "إنشاء", "مدني", "كهرباء قوي", "تحكم", "engineering", "circuit", "electronics", "mechanical",
    "civil", "thermo", "control system",
  ]),
  math: normalizedKeywordRe([
    "رياضي", "رياضيه", "رياضيات", "جبر", "تفاضل", "تكامل", "نهايات", "هندسه رياضيه", "احصاء",
    "إحصاء", "احتمال", "مصفوفات", "معادلات تفاضليه", "math", "calculus", "algebra", "statistics",
    "probability", "geometry", "differential",
  ]),
  humanities: normalizedKeywordRe([
    "تاريخ", "حضاره", "ادب", "أدب", "نقد", "فلسف", "منطق", "علم نفس", "اجتماع", "سياسه", "قانون",
    "فقه", "شريعه", "لغه عربيه", "نحو", "بلاغه", "ترجمه", "اعلام", "history", "literature",
    "philosophy", "psychology", "sociology", "law", "linguistic",
  ]),
};

/** ترتيب الحسم: الأكثر تحديدًا أولًا (طبي قبل هندسي قبل رياضي…). */
const PROFILE_PRIORITY: Exclude<TeachingProfile, "general">[] = ["medical", "cs", "engineering", "math", "humanities"];

/**
 * detectTeachingProfile — البروفايل من **المادة + الموضوع + عينة المحتوى**.
 * الموضوع بوزن مضاعف عن المادة (موضوع دوائر في مادة رياضيات ⇒ engineering)،
 * وعينة المحتوى بتكسر الجمود لما المادة والموضوع محايدة (clinical ⇒ medical
 * و code ⇒ cs و equations ⇒ math). مفيش مطابقة ⇒ general بصدق.
 */
export function detectTeachingProfile(
  subject: string | null | undefined,
  topic: string | null | undefined,
  contentSample?: string | null
): TeachingProfile {
  const subj = normalizeForMatch(subject ?? "");
  const top = normalizeForMatch(topic ?? "");

  const scores = new Map<Exclude<TeachingProfile, "general">, number>();
  const bump = (id: Exclude<TeachingProfile, "general">, by: number) => scores.set(id, (scores.get(id) ?? 0) + by);
  for (const id of PROFILE_PRIORITY) {
    const re = PROFILE_KEYWORDS[id];
    if (subj && re.test(subj)) bump(id, 1);
    if (top && re.test(top)) bump(id, 2);
  }

  // عينة المحتوى بتكسر التعادل/الجمود — مش بتتفوق على مطابقة صريحة في الموضوع.
  const contentType = detectContentType(contentSample);
  if (contentType === "clinical") bump("medical", 1.5);
  if (contentType === "code") bump("cs", 1.5);
  if (contentType === "equations") bump("math", 1.5);

  let best: Exclude<TeachingProfile, "general"> | null = null;
  let bestScore = 0;
  for (const id of PROFILE_PRIORITY) {
    const s = scores.get(id) ?? 0;
    if (s > bestScore) {
      best = id;
      bestScore = s;
    }
  }
  return best ?? "general";
}

/* ═══════════════════════════ تعليمات الـ system ═══════════════════════════ */

/** سطر نوع المحتوى — تعليمات مختصرة فوق تعليمات البروفايل. */
const CONTENT_TYPE_LINES: Record<ContentType, string> = {
  equations:
    "المحتوى فيه معادلات ورموز رياضية: اعرض المعادلات كما هي (بدون تحويلها لنص)، واشرح معنى كل رمز قبل استخدامها.",
  code: "المحتوى فيه كود: اعرض الكود في code blocks كما هو، وتحلّل الأسطر الحاسمة — ممنوع إعادة صياغة الكود كنص عادي.",
  clinical:
    "المحتوى طبي: التزم بالمصطلح السريري الدقيق، وفرّق بين الأعراض والتشخيص والعلاج عند الشرح.",
  "narrative-dates":
    "المحتوى فيه أحداث وتواريخ: التزم بالتواريخ والأسماء كما وردت في المصدر — ممنوع تغييرها أو تخمينها.",
  "diagrams-references":
    "المحتوى بيشير لرسوم أو جداول: لما الشرح يحتاج رسم، اعمل **مخططًا نصيًا** بسيطًا (أسهم/هرم/جدول نصي) بدون مكتبات ولا صور.",
  plain: "",
};

/**
 * teachingSystemPrompt — تعليمات التدريس المخصصة (فوق تعليمات اللغة الموجودة).
 * بيرجّع null لما مفيش تخصيص فعلي (general + نص عادي/بدون عينة) — من غير حشو.
 */
export function teachingSystemPrompt(
  profile: TeachingProfile,
  contentType: ContentType | null,
  lang: ContentLanguage
): string | null {
  if (profile === "general" && (contentType === null || contentType === "plain")) return null;
  const lines: string[] = [`🎓 طريقة الشرح المخصصة (بروفايل: ${TEACHING_PROFILES[profile].label}):`];
  lines.push(...TEACHING_PROFILES[profile].instructions.map((i) => `• ${i}`));
  if (contentType && contentType !== "plain") {
    const line = CONTENT_TYPE_LINES[contentType];
    if (line) lines.push(`• ${line}`);
  }
  if (lang === "en") {
    lines.push("• Write these tailored instructions' output fully in English as the language rule requires.");
  }
  return lines.join("\n");
}

/**
 * tutorTeachingLine — سطر سياق المساعد (tutorContext): البروفايل + نوع المحتوى
 * + «اشرح بطريقة تخصص {المادة}» — بدون تعديل عقد /api/unified-ai.
 */
export function tutorTeachingLine(
  subject: string,
  profile: TeachingProfile,
  contentType: ContentType | null
): string | null {
  if (profile === "general" && (contentType === null || contentType === "plain")) return null;
  const parts = [`اشرح بطريقة تخصص ${subject || "هذه المادة"} (بروفايل: ${TEACHING_PROFILES[profile].label}).`];
  if (contentType && contentType !== "plain") parts.push(`نوع محتوى الدرس: ${CONTENT_TYPE_LABELS[contentType]}.`);
  parts.push("التزم بأسلوب البروفايل ده في كل إجاباتك عن الدرس.");
  return parts.join(" ");
}
