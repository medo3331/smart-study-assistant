// lib/lab/limits.ts
//
// Phase 8 — حدود مختبر الكود، سيرفر-فقط.
// الحدود هنا مستقلة عن المزود: تُفرض قبل النداء وبعده، أيًا كان ExecutionProvider.
// سقوف الاستخدام اليومية مأخوذة كمرجعية من lib/ai/rate-limit.ts (FREE_DAILY_LIMIT=20
// / PREMIUM_DAILY_LIMIT=100) — قيم موثقة في migration وتقرير الجولة.

export const LAB_LIMITS = {
  /** سقف زمن التشغيل لكل اختبار (ms) — فوقه timedOut من المزود. */
  executionTimeoutMs: 5_000,
  /** سقف زمن الترجمة (ms) — للمزودات التي تفصل الترجمة. */
  compileTimeoutMs: 10_000,
  /** أقصى اختبارات لكل تشغيل — نفس مقياس maxQuestions في أدوات الشات. */
  maxTestsPerExercise: 20,
  /** أقصى تلميحات متدرجة لكل تمرين — يتطابق مع MAGIC_ACTION_LIMITS.maxLabHints. */
  maxHints: 5,
  /** قطع stdout المرسل للعميل (حرف) — حماية من فيضان المخرجات. */
  maxStdoutChars: 8_000,
  /** قطع stderr المرسل للعميل (حرف) — رسائل الأخطاء قد تطول جدًا. */
  maxStderrChars: 4_000,
  /** أقصى عدد تمارين في رد القائمة. */
  maxListSize: 30,
  /** أقصى حجم للمدخل القياسي (stdin) في المختبر الحر — بايت. */
  maxStdinBytes: 16_384,
} as const;

/** تشغيلات الكود لكل يوم — مجاني (مرجعية: FREE_DAILY_LIMIT في rate-limit.ts). */
export const LAB_RUN_DAILY_LIMIT_FREE = 20;
/** تشغيلات الكود لكل يوم — مدفوع (مرجعية: PREMIUM_DAILY_LIMIT). */
export const LAB_RUN_DAILY_LIMIT_PREMIUM = 100;
/** حد الاندفاع: تشغيلات كل 5 دقائق لكل طالب (نمط AGENT_LIMITS — quiz 8/3h). */
export const LAB_RUN_BURST_LIMIT = 8;
export const LAB_BURST_WINDOW_MS = 5 * 60_000;
/** حد طلبات التلميح كل 5 دقائق. */
export const LAB_HINT_BURST_LIMIT = 12;

/** رسائل فشل لطيفة موحدة — عربية، بلا تفاصيل بنية داخلية. */
export const LAB_ERRORS = {
  NOT_CONFIGURED: "مختبر الكود غير مفعّل بعد — EXECUTION_NOT_CONFIGURED.",
  GUEST: "مختبر الكود متاح للطالب المسجّل بس.",
  CODE_TOO_LARGE: "الكود أكبر من الحد المسموح (20KB) — جرب تقسمه.",
  STDIN_TOO_LARGE: "المدخلات أكبر من الحد المسموح (16KB) — جرب تصغرها.",
  DAILY_LIMIT: "خلصت حد تشغيلات النهارده في المختبر — جرب بكرة.",
  BURST_LIMIT: "استنى شوية قبل تشغيل جديد.",
  NOT_FOUND: "التمرين مش موجود.",
  HINTS_EXHAUSTED: "خلصت التلميحات المتاحة للتمرين ده.",
} as const;
