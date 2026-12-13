/**
 * lib/lesson/whiteboard/adaptive.ts — السبورة التكيفية (Adaptive Whiteboard).
 *
 * الهدف: كل مادة/نوع محتوى/مرحلة ليها أسلوب شرح ورسم مختلف على السبورة —
 * مش نمط واحد لكل حاجة. بنبني «خطة المدرّس» من محركات التخصيص الموجودة
 * أصلًا (بروفايل المادة + نوع المحتوى) ونضيف مستوى المرحلة، ونتحول لنص
 * مضغوط يتحقن في برومبت توليد السبورة.
 *
 * الملف **نقّي** (pure) — مافيش fetch ولا process.env — قابل للاختبار،
 * ومفيش أي كريدت إضافي (نفس نداء التوليد الواحد).
 */

import {
  detectContentType,
  detectTeachingProfile,
  type ContentType,
  type TeachingProfile,
} from "@/lib/lesson/teaching-profile";

/** مستوى المنهج — من study_configs.curriculum_level (null = مش محدد بصدق). */
export type WhiteboardLevel = "beginner" | "intermediate" | "advanced" | null;

export type WhiteboardTeachingPlan = {
  profile: TeachingProfile;
  contentType: ContentType | null;
  level: WhiteboardLevel;
  /**
   * نص الخطة المضغوط — يتحقن في البرومبت. null = مفيش تخصيص فعلي
   * (general + نص عادي + مستوى محايد) ⇒ مفيش حشو في البرومبت.
   */
  planText: string | null;
};

/** سقف نص الخطة — يفضل قصير عشان ماياكلش من ميزانية التوكنز للسلايدات. */
export const PLAN_MAX_CHARS = 1_600;

/* ═══════════════ أسلوب الرسم على البورد لكل بروفايل مادة ═══════════════ */

const PROFILE_BOARD_DIRECTIVES: Record<TeachingProfile, string> = {
  medical:
    "🩺 طب: استخدم أيقونات الأعضاء (kind: icon) لكل جسم، ورتّب كل فصل كمسار سببي بأسهم (السبب ← الآلية ← الأعراض/التشخيص ← العلاج)، وأضف فصل حالة سريرية قصيرة (مريض بيقدم بإيه → التفكير التشخيصي)، واكتب «توضيحي تعليمي — ليس مرجعًا» نصًا في أول فصل.",
  math:
    "🧮 رياضيات: القانون والمعادلات نص كبير واضح (kind: text) على البورد — ممنوع تحويلها لوصف لفظي؛ حل المثال صناديق مرقمة متتالية بأسهم (خطوة 1 ← خطوة 2…) مع سبب كل خطوة في الـnarration، وفصل الخلاصة فيه مسألة للطالب يحلها.",
  cs:
    "💻 برمجة: الكود صناديق نصية قصيرة (kind: text بأسطر منفصلة) بعنوان صندوق لكل خطوة؛ تتبّع التنفيذ بقيم المتغيرات كنصوص تتغير بين المقاطع؛ القرارات معين (diamond) والتدفق flowchart بأسهم واضحة.",
  engineering:
    "⚛️ هندسة/فيزياء: ارسم الوضع نفسه أولًا (المكونات والمسارات بمخطط) قبل القانون؛ القانون نص كبير ومعنى كل رمز نص صغير جنبه؛ نتايج الحساب بنص يوضح الوحدة دايمًا.",
  humanities:
    "📜 تاريخ/إنساني: خط زمني أفقي — صناديق بأسماء الأحداث فوق خط مستقيم بترتيبها، التواريخ نص جوه الصناديق **حرفيًا كما في المصدر**، وأسهم «سبب ← نتيجة» بين الأحداث المترابطة.",
  general:
    "ارسم الفكرة كمخطط مفاهيمي متوازن: المفهوم المركزي في المنتصف والتفرعات بأسهم، وكل تفرع عنصر معنون.",
};

/* ═══════════════ قالب تقسيم الفصول حسب نوع المحتوى ═══════════════ */

const CONTENT_TYPE_CHAPTER_TEMPLATES: Record<ContentType, string> = {
  equations:
    "ترتيب الفصول: الفكرة والحدس (ليه المعادلة شكلها كده) ← القانون كنص كبير ← مثال محلول خطوة بخطوة ← تحقق بالتعويض ومسألة للطالب.",
  code:
    "ترتيب الفصول: المشكلة اللي الكود بيحلها ← الكود المبسط في صناديق ← تتبع التنفيذ بقيم حية ← الأخطاء الشائعة وإزاي تتجنبها.",
  clinical:
    "ترتيب الفصول: الأساس التشريحي/الفسيولوجي ← الآلية كتدفق سببي ← العرض السريري ← التشخيص والعلاج ← حالة قصيرة للتثبيت.",
  "narrative-dates":
    "ترتيب الفصول: الخلفية والأسباب ← الخط الزمني للأحداث ← لحظة التحول (أهم حدث) ← النتائج والأثر ولماذا الحدث مهم في الامتحانات.",
  "diagrams-references":
    "الفصول تتبع الأشكال والجداول المذكورة في المادة بالترتيب — كل شكل مذكور يتعاد رسمه كاملًا على البورد (أجزاء معنونة + علاقات بأسهم).",
  plain:
    "ترتيب الفصول: افتتاحية (ليه الموضوع ده مهم وبتستخدمه فين) ← بناء المفهوم تدريجيًا من المعروف للمجهول ← مثال تطبيقي من الحياة ← خلاصة مراجعة سريعة.",
};

/* ═══════════════ لغة الشرح حسب المرحلة ═══════════════ */

const LEVEL_DIRECTIVES: Record<"beginner" | "intermediate" | "advanced", string> = {
  beginner:
    "🎯 المرحلة: مبتدئ — جمل قصيرة جدًا في الـnarration (٨-١٢ كلمة)، كل مصطلح جديد بشرح عربي فورًا، أمثلة من حياة الطالب اليومية، خطوة واحدة صغيرة في كل مقطع.",
  intermediate:
    "🎯 المرحلة: متوسط — توازن بين التبسيط والدقة العلمية، والمصطلح الإنجليزي مع أول ذكر.",
  advanced:
    "🎯 المرحلة: متقدم — عمق أكاديمي كامل، مصطلحات دقيقة بدون تبسيط زائد، اذكر الفروق الدقيقة والاستثناءات وحدود صحة القواعد.",
};

const NEUTRAL_LEVEL_LINE = "🎯 المرحلة: مش محددة — استخدم لغة واضحة موجهة لطالب جامعي عام.";

/**
 * buildWhiteboardTeachingPlan — خطة المدرّس من المادة + الموضوع + عينة
 * المحتوى + مستوى المرحلة. بترجع نصًا مضغوطًا جاهزًا للتحقن، أو null
 * بصدق لو مفيش تخصيص فعلي (مادة عامة + نص عادي + مستوى محايد).
 */
export function buildWhiteboardTeachingPlan(input: {
  subject: string | null | undefined;
  topic: string | null | undefined;
  sourceText: string | null | undefined;
  level: WhiteboardLevel;
}): WhiteboardTeachingPlan {
  const source = input.sourceText ?? null;
  const profile = detectTeachingProfile(input.subject ?? null, input.topic ?? null, source);
  const contentType = detectContentType(source);
  const level = input.level ?? null;

  const profileLine =
    profile === "general" && (contentType === null || contentType === "plain")
      ? null
      : `ترتيب الفصول: ${CONTENT_TYPE_CHAPTER_TEMPLATES[contentType ?? "plain"]}\n${PROFILE_BOARD_DIRECTIVES[profile]}`;

  const levelLine = level ? LEVEL_DIRECTIVES[level] : NEUTRAL_LEVEL_LINE;

  const parts = [profileLine, levelLine].filter((p): p is string => Boolean(p?.trim()));

  if (parts.length === 0) {
    return { profile, contentType, level, planText: null };
  }

  const planText = [`🎓 خطة المدرّس لهذا الدرس — التزم بها حرفيًا فوق القواعد العامة:`, ...parts.map((p) => `${p}`)].join(
    "\n"
  );

  return { profile, contentType, level, planText: planText.slice(0, PLAN_MAX_CHARS) };
}
