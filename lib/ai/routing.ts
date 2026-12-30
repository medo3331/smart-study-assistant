import type {
  AiChatMessage,
  AiChatPayload,
  AiChatRequest,
  AiChatResponse,
  AiImageGenerationRequest,
  AiImageGenerationResponse,
  AiImageProvider,
  AiMediaAnalysisRequest,
  AiMediaProvider,
  AiProviderName,
  AiTaskType,
  AiTextProvider,
} from "./types";
import { AiProviderError } from "./types";
import OpenAI from "openai";
import type { AiCapability } from "./health";
import { getProviderHealth, isConfigured, isUsable, recordProviderResult } from "./health";
import { isOpenRouterModelQuotaBlocked } from "./openrouter-quota";
import {
  refundWeeklyModelQuota,
  reserveWeeklyModelQuota,
  settleWeeklyModelQuota,
  weeklyQuotaIdempotencyKey,
} from "./weekly-model-quota";
import {
  MODEL_REGISTRY,
  fallbackCandidatesFor,
  getModel,
  isModelSelectable,
  paidModelsAllowed,
} from "./models";
import { isFallbackEligibleError } from "./errors";
import { withConcurrencyLimit } from "./queue";
import { getRuntimePriority, isModelRuntimeEnabled } from "./model-state";
import type { AiUsageContext } from "./usage-context";
import { recordAiUsage, type UsageStatus } from "./usage-accounting";
import { scheduleUsageRecording } from "./usage-scheduler";
import { magicEditionForPlan } from "./magic-editions";

/**
 * 🗺️ يحوّل نتيجة محاولة المزوّد لحالة `ai_usage_events`.
 *
 * ⚠️ **مش قرار تسعير** — دي تصنيف للأدلة بس. Phase 5-C5 هيقرر بعدين
 *   هل `429` أو `timeout` يُحتسب ولا لأ. إحنا بنسجّل اللي حصل بالظبط.
 *
 * | الحالة في الكود                | معناها                        | `status`               |
 * |--------------------------------|-------------------------------|------------------------|
 * | رجّع استجابة                   | نجح                           | `completed`            |
 * | `EMPTY_RESPONSE`               | ردّ، بس الناتج غير صالح       | `failed_after_response` |
 * | `AiProviderError` تاني         | فشل قبل ما يردّ أصلاً      | `failed_no_response`   |
 * | أي استثناء تاني (مش مزوّد)      | خطأ تنفيذ                 | `error`                |
 *
 * ⚠️ `skipped` **مش بنستخدمه هنا** عن قصد: التخطّي قبل أي نداء مزوّد
 *   (cooldown / مزوّد مش مُهيّأ) **مش بيولّد سطر أصلاً** — لأنه مش
 *   محاولة. لو استعملناه كنا بنكسر عقد "صف لكل محاولة فعلية" وبنقيس
 *   providers ما اتنادتش، يخلّط تحليل C5.
 */
function mapAttemptStatus(error: unknown): UsageStatus {
  if (!(error instanceof AiProviderError)) return "error";
  // ⚠️ رجّع ردّ بس الناتج مش مستخدم → الفرق بين "مفيش رد" و"رد فاشل".
  if (error.reasonCode === "EMPTY_RESPONSE") return "failed_after_response";
  return "failed_no_response";
}

/**
 * AI Boundary (Phase A) — لا coupling مع Economy بعد.
 * الحالي: AiRouter يختار provider/model عبر health + TASK_MODEL_PREFERENCE + قدرات فقط.
 */

/** سياسة المهام الحالية — مرجع التوافق والاختبارات (test-ai-router.mjs يعتمد عليه). */
export const AI_PROVIDER_BY_TASK: Readonly<Record<AiTaskType, AiProviderName>> = {
  chat: "groq",
  // B4-ROUTER (2026-12-18): الشرح اتنقل لـ Gemini — مفتاح صالح متحقَّق منه حيًا
  // (gemini-3.1-flash-lite — 1.1s قياس حي) + سياق 1M ياخد المحاضرة كاملة.
  explain: "gemini",
  summarize: "groq",
  content: "groq",
  marketing_copy: "groq",
  // مصفوفة 3A — التفضيلات الافتراضية لما ما فيش قيود قدرات أدق.
  tutor: "nvidia",
  agent: "nvidia",
  coding: "nvidia",
  quiz: "groq",
  // B4.0.2g-d1 (2026-11-06): كل مهام النصوص منتقلة من gemini إلى groq —
  // مفتاح Gemini باطل، و400 بتاعه مش retryable (شوف B4.0.2g-d2).
  flashcards: "groq",
  study_plan: "groq",
  lesson_analysis: "groq",
  mind_map: "groq",
  data_analysis: "groq",
  planning: "groq",
  business_plan: "groq",
  marketing_plan: "groq",
  roadmap: "groq",
  /**
   * TODO(B4.0.3): file_analysis exclusive to Gemini (القدرة الوحيدة في
   * MODEL_REGISTRY). Fallback (OCR + Groq) pending — capabilities.ts:6.
   * المستخدم الوحيد: /dashboard/workspace زرار «تحليل بـ Gemini».
   * لو المفتاح باطل → فشل نظيف بعد B4.0.2g-d2، بدون fallback. مؤجَّل عمداً.
   */
  file_analysis: "gemini",
  image_analysis: "gemini",  image_generation: "gemini",
  /**
   * TODO(B4.0.3): image_generation حصري لـ gemini-3.1-flash-image (مفيش بديل
   * مسجّل) — مكسورة أصلاً من يوم ما المفتاح باطل. مجمدة بالقرار (2026-11-06):
   * لا Pollinations ولا Flux في الإصدار ده. الزرار في /ai-studio.
   */
  // مهام الوسائط الجديدة — التنفيذ الفعلي بيمشي عبر Media Router المشدود
  // بالقدرات، والقيمة دي مرجعية فقط لو اتحقق من موديل مجاني مستقبلًا.
  image_edit: "gemini",
  video_generation: "gemini",
  rag_embeddings: "nvidia",
  /**
   * 🔥 **توليد الامتحانات** — Groq (مجاني + سريع + JSON موثوق).
   * الموديل السريع المفضّل: `openai/gpt-oss-20b` (من غير استدلال).
   */
  exam_generation: "groq",
  /**
   * 🎨 **مدرّس ماجيك للسبورة** — Groq (مجاني) بترتيب موديلات القوة أولًا
   * (شوف TASK_MODEL_PREFERENCE.whiteboard_tutor).
   */
  whiteboard_tutor: "groq",
  // مراجعة التفريغ بعد ASR: نيمترون عبر FreeAI، مع بدائل داخل المهمة.
  transcript_review: "freeai",
};

/**
 * القدرات المطلوبة لكل نوع مهمة. مهام الوسائط والصور محتكرة بمزوّدها —
 * لا fallback عابر للقدرات أبدًا: فشل تحليل ملف/صورة لازم يوصل كمَا هو
 * مش يتنكّر كرد نصي ناجح.
 */
const TASK_CAPABILITIES: Readonly<Record<AiTaskType, AiCapability[]>> = {
  chat: ["text"],
  explain: ["text"],
  summarize: ["text"],
  content: ["text"],
  marketing_copy: ["text"],
  // المدرّس/الوكيل: تدفقات نصية تفاعلية بسيطة المتطلبات — التفضيل بيحددها
  // مصفوفة TASK_MODEL_PREFERENCE مش القدرات.
  tutor: ["text"],
  agent: ["text"],
  coding: ["text", "coding"],
  // مهام الدراسة المنظمة: الناتج JSON بيعدّي من validateStructured قبل الاستخدام،
  // فعشان كده القدرة structured_output إلزامية مش اختيارية.
  quiz: ["text", "structured_output"],
  flashcards: ["text", "structured_output"],
  mind_map: ["text", "structured_output"],
  planning: ["text", "reasoning"],
  study_plan: ["text", "reasoning"],
  lesson_analysis: ["text", "reasoning"],
  business_plan: ["text", "reasoning"],
  marketing_plan: ["text", "reasoning"],
  roadmap: ["text", "reasoning"],
  data_analysis: ["text", "structured_output"],
  file_analysis: ["file_analysis"],
  image_analysis: ["vision"],
  image_generation: ["image_generation"],
  // التعديل بيحتاج فهم الصورة + توليدها معًا — لحد ما يتحقق موديل بالقدرتين
  // هيفضل بدون مرشحين (MEDIA_MODEL_UNAVAILABLE) وده الصح.
  image_edit: ["vision", "image_generation"],
  video_generation: ["video_generation"],
  rag_embeddings: ["embeddings"],
  /**
   * 🔥 **توليد الامتحانات**: القدرة `text` بس (مش structured_output) —
   * لأن الـJSON بيتحقّق منه **بتطبيقنا** (parse + validate + إصلاح)،
   * فمش محتاجين capability القاسية — وبكده موديل الاستدلال
   * (gpt-oss-120b) يفضل متاح كـ**بديل أخير** لو كل الب-fast وقعوا.
   */
  exam_generation: ["text"],
  /**
   * 🎨 **مدرّس ماجيك للسبورة**: القدرة `text` بس — الـ JSON بيتحقق منه
   * بتطبيقنا (parse + validate + إعادة بأضيق برومبت) فمش محتاجين
   * structured_output القاسية، وده بيخلي موديل الاستدلال القوي متاح.
   */
  whiteboard_tutor: ["text"],
  // خروجي مراجعة التفريغ JSON؛ النص الأصلي وtimestamps بيتحفظوا كما هم.
  transcript_review: ["text", "structured_output"],
};

/**
 * مصفوفة تفضيل موديلات Task 3A — ترتيب التجربة الفعلي للمهام الاستراتيجية.
 * دي تفضيلات مش تصاريح: الموديل بيتخطى لو موقوف أو غير صحي أو مش مؤهل.
 * المفتاح = معرّف موديل مسجّل في MODEL_REGISTRY (بيترمى خطأ لو اتغيّر غلط).
 *
 * ⚠️ **موديل معطّل (`enabled: false`) مكانُه مش هنا أصلًا**: الراوتر بيتخطّاه
 *    ديناميكيًا، فالوجود في المصفوفة بيضيّع محاولة فاشلة قبل المرشّح التاني —
 *    والأساسي تحديدًا لازم يكون مفعّل فعلاً. (deepseek-v4-flash اتشال من كل
 *    المصفوفات على الأساس ده — ظل مسجّل في MODEL_REGISTRY بس معطّل لحد
 *    ما يتحقق من جديد عبر scripts/verify-nvidia-models.mjs.)
 */
export const TASK_MODEL_PREFERENCE: Partial<Record<AiTaskType, readonly string[]>> = {
  /**
   * 🔥 **الدردشة** — موديل **سريع + قوي في العربية** أولاً.
   *
   * ⚠️ **قياس حي 2026-12-23** (scripts/evals/live-model-check.mjs — 5 أسئلة):
   *   · gpt-oss-20b: عربي مختلط لغات والكتابة فصحى مش مصرية ⇒ اتنزل للآخر.
   *   · nemotron-3.5-lightning-30b-a3b: **موديل تفكير** — بيصرف كل التوكنز
   *     على `reasoning_content` ويطلع `content: null` ⇒ EMPTY_RESPONSE
   *     وحتمي fallback (وقت وكوتة ضايعين). ⛔ اتشال من سلسلة الدردشة.
   *   · gpt-oss-120b: ~600ms وعربي طبيعي جيد ⇒ **الأول** (القياس نفى إنه بطيء).
   *   · gemini-3.1-flash-lite كان الأفضل لهجةً (~900ms) لكنه **ممنوع في chat
   *     بقرار سياسة الكوتة (2026-12-18)** — الكوتة للمهمات التقيلة.
   */
  chat: [
    "openai/gpt-oss-120b",            // Groq — سريع + عربي جيد (قياس حي)
    "openai/gpt-oss-20b",             // Groq — بديل سريع ورخيص
    "cheaperinference/beam-contributor", // FreeAI — أول بديل بعد Groq
    "cheaperinference/glyph-cluster",   // FreeAI — احتياطي أبطأ
    // ⛔ nemotron-3.5-lightning-30b-a3b و nemotron-3-ultra-550b-a55b اتشالوا:
    //    موديلات تفكير ⇒ content فاضي على الدردشة السريعة.
    // ⛔ Gemini مش في القائمة الثابتة (كوتة 2026-12-18) — لكن المحصلين
    //    Pro/Ultra بياخدوه أول عبر withTierChatPreference في الـ route.
  ],
  /**
   * 🔥 **توليد الامتحانات** — سريع + JSON موثوق (و**مش** استدلال).
   *
   * ⚠️ **ليه**: التوليد = نداءات JSON طويلة متتابعة (ملخص + أسئلة لكل
   *    قطعة). موديل الاستدلال بيرemd وقت ⇒ مهلة 60s ⇒ 504 ثم 502 من
   *    المنصة. الترتيب: سريع ⇒ سريع-متوسط ⇒ قوي ⇒ استدلال (آخر أمل).
   *
   * ⚠️ **الترتيب مهم**: كل موديل بيتجَرّب لو前面的ه فشل (429/5xx) ⇒
   *    فلو `gpt-oss-20b` اتعيط، بينزل追記 للـNVIDIA ومن بعده للـOpenRouter.
   */
  exam_generation: [
    "openai/gpt-oss-20b",             // Groq — سريع + structured_output ✓
    "nvidia/nemotron-3.5-lightning-30b-a3b", // سريع جداً (لو مفتاح NVIDIA صالح)
    "nvidia/nemotron-3-ultra-550b-a55b",
    "openai/gpt-oss-120b",            // آخر resort (استدلال — أبطأ)
    // 🛟 Gemini آخر أمل — بعد كل البديل. JSON بيتحقق عندنا فمفيش مشكلة.
    "gemini-3.1-flash-lite",
  ],
  /**
   * 🔥 **الشرح** — Gemini أولاً (B4-ROUTER 2026-12-18).
   *
   * ⚠️ **ليه**: المفتاح اتصحّح واتحقق منه حيًا — والموديل gemini-3.1-flash-lite
   *    سريع جدًا (1.1s قياس حي؛ 3.6-flash كان بياخد 57s واتوقّف).
   *    سياق 1M يعني المحاضرة/الملف الطويل يدخل كامل من غير تقسيم، والشرح
   *    محتاج تفكير — وgpt-oss-120b فضل بديل أول لو Gemini ضغط/فشل.
   */
  explain: [
    "gemini-3.1-flash-lite",          // Gemini — سياق 1M + رؤية (1.1s قياس حي)
    "openai/gpt-oss-120b",            // Groq — استدلال (بديل أول)
    "cheaperinference/beam-contributor", // FreeAI — أول بديل استدلال
    "cheaperinference/glyph-cluster",   // FreeAI — احتياطي أبطأ
    "nvidia/nemotron-3-ultra-550b-a55b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    // 🛟 ملاحظة سياسة (2026-12-18): explain **استثناء مقصود** — Gemini أساسي
    // هنا بقرار صريح من المالك (Groq بيفشل في الشرح تحديدًا: JSON طويل
    // متتابع ⇒ استدلال ⇒ 504/502). مفيش تكرار تاني لـ Gemini في آخر
    // السلسلة — المرشّح الأول بيغطي الدور، والتكرار مالوش لازمة.
  ],
  coding: [
    // ⚠️ `deepseek-v4-flash` اتشال — معطّل (404 فعليًا، اتأكد مرتين).
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "openai/gpt-oss-120b",            // Groq كمان احتياطي
    "cheaperinference/beam-contributor", // FreeAI — أول بديل برمجي
    "cheaperinference/glyph-cluster",   // FreeAI — احتياطي أبطأ
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  agent: [
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-ultra-550b-a55b",
    "cheaperinference/beam-contributor",
    "cheaperinference/glyph-cluster",
    "openai/gpt-oss-120b",
  ],
  // B4.0.2g-d1: تفضيلات المهام المنتقلة من gemini — مفيش أي موديل Gemini هنا.
  // تجميعة structured_output: gpt-oss-20b أولًا (20b عنده structured_output،
  // 120b لأ) — fusion: flashcards/mind_map/data_analysis نصوص JSON مُتحقَّقة.
  flashcards: [
    "openai/gpt-oss-20b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  mind_map: [
    "openai/gpt-oss-20b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  data_analysis: [
    "openai/gpt-oss-20b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  // تجميعة reasoning: gpt-oss-120b أولًا (نصوص + استدلال — curriculum وخطط).
  study_plan: [
    "openai/gpt-oss-120b",
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-ultra-550b-a55b",
    // ⛔ مفيش Gemini — سياسة كوتة Gemini (2026-12-18): مهمة رخيصة متوسطة الحجم،
    //    الكوتة محجوزة للمهمات التقيلة (explain/exam/whiteboard).
  ],
  lesson_analysis: [
    "openai/gpt-oss-120b",
    "nvidia/nemotron-3-ultra-550b-a55b",
    // ⛔ مفيش Gemini — نفس سياسة كوتة Gemini (2026-12-18).
  ],
  planning: [
    "nvidia/nemotron-3.5-lightning-30b-a3b", // nvidia أولًا — زي المصفوفة الأصلية
    "openai/gpt-oss-120b",
  ],
  business_plan: [
    "openai/gpt-oss-120b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  marketing_plan: [
    "openai/gpt-oss-120b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  roadmap: [
    "openai/gpt-oss-120b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  tutor: [
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "openai/gpt-oss-120b",            // Groq ثانياً حسب المصفوفة
    "cheaperinference/beam-contributor",
    "cheaperinference/glyph-cluster",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  quiz: [
    "openai/gpt-oss-20b",             // Groq أولاً — والمهمة محتاجة structured_output
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "nvidia/nemotron-3-ultra-550b-a55b",
  ],
  // ⚠️ rag_embeddings مفيش له مصفوفة تفضيل هنا: embed-1b القديم اتأكد اختفاؤه
  //    من الحساب (2026-11-06) والبديل 3.5 معطّل لحين بروب /v1/embeddings
  //    (D-REAL-008) — وعقد الترتيب ممنوع فيه معطّل في المصفوفات. الراوتر
  //    بيلمّ موديل embeddings من MODEL_REGISTRY لوحده؛ لما 3.5-embed يتفعّل
  //    بعد البروب هيبقى الأساسي تلقائيًا.
  /**
   * 🎨 **مدرّس ماجيك للسبورة** — القوة أولًا.
   *
   * ⚠️ **ليه العكس بتاع الشات**: السبورة = فهم محتوى تعليمي كامل (ثانوي
   *    لجامعي) وتحويله لدرس JSON منظّم بأسلوب مدرّس حقيقي — دي محتاجة
   *    استدلال وفهم مش سرعة. الترتيب: استدلال قوي ⇒ قوي عام ⇒ سريع
   *    (احتياطي تحت الضغط) — والـ JSON بيتحقق عندنا فمفيش مشكلة.
   */
  whiteboard_tutor: [
    "openai/gpt-oss-120b",                 // Groq — استدلال قوي (الفهم والتدريس)
    "nvidia/nemotron-3-ultra-550b-a55b",   // قوي عام
    "openai/gpt-oss-20b",                  // سريع — احتياطي تحت الضغط
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    // 🛟 وقاية الوقع — لما Groq وNVIDIA يقعوا كلهم (زي حوادث 429/413 المتكررة)
    // Gemini يستلم المهمة بدل ما الطالب يشوف فشل. كوته اليومية صغيرة
    // (~20 طلب) فبتتكفي كطوارئ، والحد بيتفرض من جدول ai_models.
    "gemini-3.1-flash-lite",
  ],
  // مراجعة التفريغ: نيمترون أولًا، ثم beam وglyph عند الأعطال المؤقتة.
  transcript_review: [
    "cheaperinference/nemotron-3.5-lightning-free",
    "cheaperinference/beam-contributor",
    "cheaperinference/glyph-cluster",
  ],
};

/**
 * ⏱️ حد أدنى للمهلة حسب المهمة — المهمات الاستدلالية الطويلة (JSON متتابع كبير)
 * كانت بتقع في مهلة المزوّد الافتراضية (Groq 20s / NVIDIA 30s) **قبل ما الموديل
 * يكمّل إطلاقًا** — أدلة حقيقية: `explain` على groq-120b وقع عند 21.5s،
 * و`lesson-whiteboard`/`explain` على nemotron-ultra وقعوا عند 30.0s بالظبط
 * (2026-12-17/18) ⇒ «All AI candidates failed» رغم إن الموديلات كانت هتكمّل.
 * الراوتر بيرفع المهلة للأرضية دي قبل الاستدعاء، والمزوّد ياخد أطول قيمة.
 */
export const TASK_TIMEOUT_FLOOR_MS: Partial<Record<AiTaskType, number>> = {
  explain: 60_000,
  whiteboard_tutor: 60_000,
  exam_generation: 60_000,
  lesson_analysis: 60_000,
  transcript_review: 60_000,
};

export function capabilitiesForTask(task: AiTaskType): AiCapability[] {
  return TASK_CAPABILITIES[task];
}

export type RouteCandidate = {
  provider: AiProviderName;
  /** undefined = سياسة المزوّد الحالية (default model عند المزوّد نفسه). */
  model?: string;
};

export type RouterAttempt = {
  provider: AiProviderName;
  model?: string;
  ok: boolean;
  /** سبب الفشل الآمن — حالة HTTP فقط، بدون أي محتوى استجابة. */
  reason?: string;
};

export type AiRoutedResponse = AiChatResponse & {
  /** موجود فقط لو حصل fallback فعلي — للتلميحات والمراقبة. */
  fallback?: { attempts: RouterAttempt[] };
};

/** خطأ الراوتر نفسه (مش المزوّد): مفيش مرشح صالح للمهمة. */
export class AiRouteError extends Error {
  readonly task: AiTaskType;
  readonly reasons: RouterAttempt[];

  constructor(message: string, task: AiTaskType, reasons: RouterAttempt[]) {
    super(message);
    this.name = "AiRouteError";
    this.task = task;
    this.reasons = reasons;
  }
}

/**
 * هل الخطأ ده يستحق تجربة مرشّح تاني؟ (المنطق في errors.ts — B4.0.2g-d2):
 * - 400/413/422: طلبنا نفسه باين غلط — تكراره على مزوّد تاني مضيعة وضوضاء.
 *   استثناء واحد: 400 «API key not valid» = مفتاح باطل، يستاهل مزوّد تاني.
 * - 401/403/503: خطأ تهيئة لهذا المزوّد بالتحديد — نسيبه ونجرّب
 *   مزوّد مختلف لو متاح، بس مش نفس المزوّد تاني.
 * - 408/429/5xx: أعطال مؤقتة — تستاهل fallback.
 */
function shouldTryNextCandidate(error: { status: number; message?: string }): boolean {
  return isFallbackEligibleError(error.status, error.message);
}

/**
 * ترتيب المرشحين لمهمة نصية:
 * ١) مصفوفة تفضيل المهمة (لو موجودة): موديل مسجّل + قابل للاختيار + صحة المزوّد بتسمح.
 * ٢) موديلات مزوّد السياسة المؤهَّلة للقدرات المطلوبة بترتيب أولويتها.
 * ٣) باقي المزوّدات بموديلاتها المؤهَّلة (بترتيب fallback داخلية).
 *
 * البوابة الموحّدة في كل الحالات: enabled + freeEndpoint + تهيئة المزوّد + صحته.
 */
/**
 * 🔀 **تجاوز بيئي لاختيار موديلات التوليد** — `EXAM_GENERATION_MODELS`.
 *
 * ⚠️ **ليه**: في الإنتاج كل نداءات لـGroq بس وتوقّفت. تشغيل
 *    موديل تاني (مثل `qwen/qwen3.8-27b`) لازم يكون **قرار
 *    تشغيلي** مش تعديل كود ⇒ متغير بيئة في Vercel = تبديل فوري ✓
 *    من غير إعادة نشر.
 *
 * ⚠️ **الموديل لازم يكون مسجّل في `MODEL_REGISTRY`** (و `enabled`) وإلا
 *    الراوتر يتجاهله (بالتصميم) ✓.
 */
export function primaryProviderForTask(
  task: AiTaskType,
  hasImage: boolean
): AiProviderName {
  if (hasImage) return "openrouter";
  /**
   * 🔀 **تجاوز بيئي لمزوّد التوليد** — `EXAM_GENERATION_PROVIDER`.
   *
   * ⚠️ **ليه**: لو Groq بقى مشغول/محدود في الإنتاج، التحول لـ
   *    `openrouter` (موديلات سريعة زي `openai/gpt-4o-mini`) قرار تشغيلي
   *    بمتغير بيئة، من غير كود وإعادة نشر ✓.
   */
  if (task === "exam_generation") {
    const override = (process.env.EXAM_GENERATION_PROVIDER ?? "").trim();
    if (override === "openrouter" || override === "groq" || override === "nvidia") {
      return override;
    }
  }
  return AI_PROVIDER_BY_TASK[task];
}

export function preferenceForTask(task: AiTaskType): readonly string[] {
  if (task === "exam_generation") {
    const override = (process.env.EXAM_GENERATION_MODELS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (override.length > 0) return override;
  }
  return TASK_MODEL_PREFERENCE[task] ?? [];
}

/**
 * OpenRouter يحتاج قفل لكل موديل، مش قفل للمزوّد كله بعد 429.
 * الحالات الأخرى تفضل سلوك الصحة العام كما هو.
 */
function isProviderUsableForCandidate(provider: AiProviderName, modelId?: string): boolean {
  if (provider !== "openrouter") return isUsable(provider);
  if (!isConfigured(provider)) return false;
  const health = getProviderHealth(provider);
  if (health === "AUTH_ERROR") return false;
  if (!modelId && health === "RATE_LIMITED") return false;
  return !isOpenRouterModelQuotaBlocked(modelId);
}

export function routeCandidates(
  task: AiTaskType,
  now: Date = new Date(),
  options?: { hasImage?: boolean }
): RouteCandidate[] {
  void now;
  const hasImage = Boolean(options?.hasImage);
  const required = hasImage
    ? [...TASK_CAPABILITIES[task], "vision" as AiCapability]
    : TASK_CAPABILITIES[task];
  const primaryProvider = primaryProviderForTask(task, hasImage);
  const allowPaid = paidModelsAllowed();
  const candidates: RouteCandidate[] = [];

  const pushIfEligible = (provider: AiProviderName, modelId?: string) => {
    // ممنوع تكرار نفس (provider, model) أو حتى نفس provider بمرشح أدنى لو
    // المزوّد أصله مش مكتمل التهيئة — NOT_CONFIGURED حالة ثابتة.
    if (!isConfigured(provider)) return;
    if (provider === "openrouter" && !isProviderUsableForCandidate(provider, modelId)) return;
    if (modelId) {
      let model;
      try {
        model = getModel(modelId);
      } catch {
        return; // معرّف غير مسجّل في السجل — يتجاهل بدل ما يكسر الراوتبغ.
      }
      // البوابة الموحّدة: enabled + free-only + القدرات المطلوبة كلها.
      if (!isModelSelectable(model, allowPaid)) return;
      // Phase 2: بوابة الداتابيز اللحظية — ai_models.enabled + daily_limit
      // (الكاش بيتحدث من entry points؛ مفيش حالة = نكمل بقيمة السجل — موثق في model-state.ts).
      if (!isModelRuntimeEnabled(model.id, model.enabled)) return;
      if (!required.every((capability) => model.capabilities.includes(capability))) return;
      if (candidates.some((c) => c.provider === provider && c.model === model.id)) return;
      candidates.push({ provider, model: model.id });
    } else {
      if (candidates.some((c) => c.provider === provider && c.model === undefined)) return;
      candidates.push({ provider });
    }
  };

  // ١) مصفوفة تفضيل المهمة — بالترتيب المعلن، والموقوف/غير الصحي بيتخطى ديناميكيًا.
  for (const modelId of preferenceForTask(task)) {
    const preferred = MODEL_REGISTRY.find((model) => model.id === modelId);
    if (!preferred || !isProviderUsableForCandidate(preferred.provider, preferred.id)) continue;
    if (hasImage && preferred.provider === "gemini") continue;
    pushIfEligible(preferred.provider, preferred.id);
  }

  // ٢+٣) مزوّد السياسة الأول، ثم باقي المزوّدات.
  const primaryModels = MODEL_REGISTRY.filter(
    (m) =>
      m.provider === primaryProvider &&
      isModelSelectable(m, allowPaid) &&
      required.every((capability) => m.capabilities.includes(capability))
  ).sort((a, b) => getRuntimePriority(a.id, a.priority) - getRuntimePriority(b.id, b.priority));
  for (const model of primaryModels) pushIfEligible(primaryProvider, model.id);
  // المرشّح العام (بدون موديل محدد) بيتقبل فقط لو المزوّد أصله عنده موديل
  // قابل للاختيار — مزوّد كل موديلاته موقوفة/مستثناة ماينفعش يتخطى البوابة
  // بمرشح عام من غير موديل.
  const primaryHasSelectableModels = MODEL_REGISTRY.some(
    (m) =>
      m.provider === primaryProvider &&
      isModelSelectable(m, allowPaid) &&
      (m.provider !== "openrouter" || !isOpenRouterModelQuotaBlocked(m.id))
  );
  if (primaryModels.length === 0 && primaryHasSelectableModels) {
    pushIfEligible(primaryProvider);
  }

  // مزوّدات بديلة — بس اللي حالتهم بتسمح بالاستخدام الآن.
  //
  // ⚠️ **`gemini` مش مسموح كـ fallback** (2026-11-12): المفتاح في
  //    `.env.local` **باطل** (`API_KEY_INVALID` — وهو فعلياً مفتاح NVIDIA
  //    متحط في المكان الغلط). وهو موجود ⇒ `isConfigured("gemini")` =
  //    true ⇒ كان بيتبعت لكل نداء كنصير أخير وبيضيّع وقته في 400.
  //    (قرار المستخدم: «شيل Gemini من سلسلة الـ fallback لو مفيش مفتاح
  //    جديد» — ومفيش مفتاح جديد لحد الآن.)
  //
  //    ⚠️ **ايه اللي ماتغيرش**: Gemini **still** مزوّد **أساسي** للمهام
  //    اللي هو محتكر فيها (`file_analysis` · `image_analysis` ·
  //    `image_generation` · `image_edit` · `video_generation`) — دي بتفشل
  //    نضيفة برسالة واضحة بدل ما يبقى مفيش مرشّح خالص.
  const otherProviders = [...new Set(MODEL_REGISTRY.map((m) => m.provider))].filter(
    (p) => p !== primaryProvider && p !== "gemini"
  );
  for (const provider of otherProviders) {
    if (provider === "openrouter") {
      if (!isConfigured(provider) || getProviderHealth(provider) === "AUTH_ERROR") continue;
    } else if (!isUsable(provider)) continue;
    const providerModels = fallbackCandidatesFor(provider).filter(
      (m) =>
        isModelSelectable(m, allowPaid) &&
        required.every((capability) => m.capabilities.includes(capability))
    );
    for (const model of providerModels) pushIfEligible(provider, model.id);
  }

  return candidates;
}

function detectImageInMessages(messages: AiChatMessage[]): boolean {
  for (const m of messages) {
    if (Array.isArray(m.content)) {
      if (m.content.some((part) => part && part.type === "image_url")) return true;
    }
  }
  return false;
}

export class AiRouter {
  private readonly providers: Partial<Record<AiProviderName, AiTextProvider>>;

  constructor(providers: AiTextProvider[]) {
    this.providers = Object.fromEntries(providers.map((provider) => [provider.name, provider]));
  }

  getProviderName(task: AiTaskType): AiProviderName {
    return AI_PROVIDER_BY_TASK[task];
  }

  /**
   * @param usage **اختياري**: سياق الطلب المنطقي. لو اتمرّر، بنسجّل **محاولة
   *   لكل نداء مزوّد فعلي**. لو اتخطّى، المسجّل بيشتغل عادي و**مافيش
   *   تسجيل** — وده اللي بيخلّي C3 صفر سلوك على المسارات اللي لسه
   *   ما اتربطتش (دي C4).
   */
  async completeChat(
    task: AiTaskType,
    input: AiChatRequest,
    usage?: AiUsageContext,
  ): Promise<AiRoutedResponse> {
    return withConcurrencyLimit(() => this.completeChatInner(task, input, usage));
  }

  private async completeChatInner(
    task: AiTaskType,
    input: AiChatRequest,
    usage?: AiUsageContext,
  ): Promise<AiRoutedResponse> {
    /**
     * 🧭 السياق الواحد للطلب المنطقي — بيتحدّد **مرة واحدة** هنا.
     *
     * ⚠️ ليه `input.usage` الأول؟ لأن الـ route بيمرّره جوه
     *   `AiChatRequest` (أضيق تغيير ممكن). والمعامل الصريح موجود لو حد
     *   مرّره يدويًا من غير ما يعدّل الـ input.
     *
     * 🚫 **مافيش جيل هنا:** لو `usage` غايب، النتيجة `undefined` ←
     *   المسجّل بيشتغل ومافيش تسجيل. الهوية بتتولّد عند حدّ الطلب
     *   (`resolveUsageRequestContext`) مش هنا — وده اللي بيمنع تكرار
     *   أو ضياع الـ identity.
     */
    const ctx = usage ?? input.usage;
    const hasImage = detectImageInMessages(input.messages) || Boolean((input as { imageDataUrl?: string }).imageDataUrl);
    const mediaOnly = TASK_CAPABILITIES[task].some((capability) => capability === "vision" || capability === "file_analysis");

    // مهام الوسائط: بدون أي fallback عابر للقدرات.
    if (mediaOnly || task === "image_generation") {
      const providerName = this.getProviderName(task);
      const provider = this.providers[providerName];
      if (!provider) throw new Error(`AI provider \"${providerName}\" is not available for task \"${task}\".`);
      // 🧾 الطلب ده محاولة واحدة دايمًا (مافيش fallback قبل الوسائط)،
      //   فـ attemptNo = 0 ومكانش فيه أي حدث قبله.
      const startedAt = Date.now();
      try {
        const response = await provider.completeChat(input);
        recordProviderResult(providerName, { ok: true });
        // 🧾 نقطة قياس #1 — نفس حدّ المزوّد الحقيقي، مش حوالين النداء.
        if (ctx) {
          await scheduleUsageRecording(() => recordAiUsage({
            userId: ctx.userId ?? null,
            feature: ctx?.feature ?? task,
            operationId: ctx.operationId,
            idempotencyKey: ctx.idempotencyKey,
            attemptNo: 0,
            provider: providerName,
            model: response.model,
            status: "completed",
            units: 1,
            promptTokens: response.usage?.promptTokens,
            completionTokens: response.usage?.completionTokens,
            latencyMs: Date.now() - startedAt,
            metadata: { path: "media", source: ctx.source, ...ctx.diagnostics },
          }));
        }
        return response;
      } catch (error) {
        if (error instanceof AiProviderError) {
          recordProviderResult(providerName, { ok: false, status: error.status, reason: `HTTP ${error.status}` });
        }
        // 🧾 نقطة قياس #1 (فشل) — بنسجّل قبل إعادة الرمي، مش بعدها، عشان
        //   النتيجة بتتغيّر أصلاً لو الـ recording نجح.
        if (ctx) {
          await scheduleUsageRecording(() => recordAiUsage({
            userId: ctx.userId ?? null,
            feature: ctx?.feature ?? task,
            operationId: ctx.operationId,
            idempotencyKey: ctx.idempotencyKey,
            attemptNo: 0,
            provider: providerName,
            model: input.model,
            status: mapAttemptStatus(error),
            units: 1,
            latencyMs: Date.now() - startedAt,
            metadata: { path: "media", source: ctx.source, ...ctx.diagnostics },
          }));
        }
        throw error;
      }
    }

    const attempts: RouterAttempt[] = [];
    const candidates = routeCandidates(task, new Date(), { hasImage });

    if (candidates.length === 0) {
      throw new AiRouteError(
        `No eligible AI provider is configured for task \"${task}\".`,
        task,
        []
      );
    }

    // سقف صريح ضد إعادة المحاولة اللانهائية. لما FreeAI يكون مرشح،
    // بنسمح بمحاولة رابعة حتى يكون glyph فعليًا بديلًا بعد beam.
    const MAX_ATTEMPTS = Math.min(
      candidates.length,
      candidates.some((candidate) => candidate.provider === "freeai") ? 4 : 3,
    );

    // مزوّدات استبعدناها نهائيًا بعد خطأ تهيئة (401/403/503) — لا نلمسها تاني.
    const excludedProviders = new Set<AiProviderName>();
    let attemptsMade = 0;

    for (const candidate of candidates) {
      if (attemptsMade >= MAX_ATTEMPTS) break;
      if (excludedProviders.has(candidate.provider)) continue;
      const provider = this.providers[candidate.provider];
      if (!provider) {
        attempts.push({ provider: candidate.provider, model: candidate.model, ok: false, reason: "provider not instantiated" });
        excludedProviders.add(candidate.provider);
        continue;
      }
      const health = getProviderHealth(candidate.provider);
      // OpenRouter: 429 لموديل لا تقفل بقية موديلاته. الموديل بلا اسم
      // يعتمد على default المزوّد، فلذلك يتخطى عند RATE_LIMITED.
      const openRouterBlocked =
        candidate.provider === "openrouter" &&
        (isOpenRouterModelQuotaBlocked(candidate.model) ||
          (!candidate.model && health === "RATE_LIMITED"));
      // بنتخطى المزوّد عند الإشارات الصلبة فقط: كوتة خلصت أو مفتاح مرفوض.
      // حالات زي UNAVAILABLE/TIMEOUT بعد عطل واحد ما تمنعش تجربة الموديل
      // التالي لنفس المزوّد — ده أساس الـ fallback داخل المزوّد نفسه.
      if (
        openRouterBlocked ||
        health === "AUTH_ERROR" ||
        (candidate.provider !== "openrouter" && health === "RATE_LIMITED")
      ) {
        attempts.push({ provider: candidate.provider, model: candidate.model, ok: false, reason: `${health} cooldown` });
        continue;
      }

      // ⏱️ أرضية المهلة حسب المهمة — أطول قيمة بين طلب المستدعي وأرضية المهمة.
      //    `|| undefined` يحافظ على غياب المهلة لو الاتنين فاضيين (سلوك المزوّد الافتراضي).
      const timeoutFloorMs = TASK_TIMEOUT_FLOOR_MS[task] ?? 0;
      const effectiveTimeoutMs = Math.max(input.timeoutMs ?? 0, timeoutFloorMs) || undefined;
      const request: AiChatRequest = {
        ...input,
        ...(candidate.model ? { model: candidate.model } : {}),
        timeoutMs: effectiveTimeoutMs,
        // كوتة مزوّد مش تستاهل انتظار جوه النداء: الراوتر هيتقل للبديل فورًا.
        retryOnRateLimit: false,
      };

      // Weekly free-provider quota is reserved per actual model attempt, not
      // once per HTTP request. This lets the next model be tried when a
      // user's weekly allowance for the current model is exhausted.
      const quotaUserId = ctx?.userId;
      const quotaModel = candidate.model ?? input.model;
      const quota = quotaUserId && quotaModel
        ? await reserveWeeklyModelQuota({
            userId: quotaUserId,
            modelId: quotaModel,
            idempotencyKey: weeklyQuotaIdempotencyKey(
              ctx.idempotencyKey,
              candidate.provider,
              quotaModel,
              attemptsMade,
            ),
            input: request,
          })
        : { allowed: true as const, reservation: null };
      if (!quota.allowed) {
        if (quota.degraded) {
          throw new AiProviderError("Weekly model quota is unavailable", 503, candidate.provider);
        }
        attempts.push({
          provider: candidate.provider,
          model: candidate.model,
          ok: false,
          reason: "WEEKLY_QUOTA_EXCEEDED",
        });
        continue;
      }
      const quotaReservation = quota.reservation;
      const startedAt = Date.now();
      // 🧾 ترقيم المحاولات: بنلتقط القيمة **قبل** الزيادة، فالأول = 0.
      //
      // ⚠️ **ليه العدّاد موجود هنا بالظبط:** السطر ده بيجي بعد كل الـ
      //   pre-flight skips (مزوّد مش مُهيّأ / cooldown) — فبنية العدّاد
      //   نفسها **ضامنة** إن attemptNo بيتحسب للمحاولات الفعلية بس،
      //   ومزوّد ما اتنادىش ما بياخدش رقم. ده اللي بيحقق شرط
      //   "pre-flight skip ما بيولّدش حدث" من غير أي منطق إضافي.
      const attemptNo = attemptsMade;
      attemptsMade++;
      try {
        const response = await provider.completeChat(request);
        await settleWeeklyModelQuota(quotaReservation, response.usage);
        recordProviderResult(candidate.provider, { ok: true, latencyMs: Date.now() - startedAt });
        attempts.push({ provider: candidate.provider, model: candidate.model ?? response.model, ok: true });
        // 🧾 ★ نقطة القياس الحقيقية — جوّه الـ fallback loop، عند
        //   `provider.completeChat` بالظبط. سطر واحد لكل محاولة.
        //
        //   ⚠️ `operationId` و `idempotencyKey` **ثابتين** من الـ context
        //   الواحد بتاع الطلب المنطقي — الفرق الوحيد بين السطرين هو
        //   `attemptNo` (0=Groq، 1=NVIDIA). دي كل الفكرة: طلب واحد
        //   ب-advances جوه، مش سطر واحد لكل request.
        //
        //   🛡️ `void` مقصود: بنسجّل **بشكل مقطوع** (fire-and-forget) عشان
        //   بطء/تعطّل الـ DB مايضيفش latency لرد المستخدم. و`recordAiUsage`
        //   متصمّم إنه مايرميش أبدًا، فمافيش خطر unhandled rejection.
        if (ctx) {
          await scheduleUsageRecording(() => recordAiUsage({
            userId: ctx.userId ?? null,
            feature: ctx?.feature ?? task,
            operationId: ctx.operationId,
            idempotencyKey: ctx.idempotencyKey,
            attemptNo,
            provider: candidate.provider,
            model: candidate.model ?? response.model,
            status: "completed",
            units: 1,
            // ⚠️ بنحفظ اللي المزوّد رجّعه بس — مافيش أي تقدير. المزوّد
            //   اللي مش بيرجّع usage بيسجّل null وده صحيح.
            promptTokens: response.usage?.promptTokens,
            completionTokens: response.usage?.completionTokens,
            latencyMs: Date.now() - startedAt,
            metadata: { path: "chat", source: ctx.source, attemptCount: attemptNo + 1, ...ctx.diagnostics },
          }));
        }
        return attempts.length > 1
          ? { ...response, fallback: { attempts: [...attempts] } }
          : response;
      } catch (error) {
        await refundWeeklyModelQuota(quotaReservation);
        const status = error instanceof AiProviderError ? error.status : 500;
        const reason =
          error instanceof AiProviderError && error.reasonCode === "EMPTY_RESPONSE"
            ? "EMPTY_RESPONSE"
            : error instanceof AiProviderError
              ? `HTTP ${status}`
              : "unexpected error";
        recordProviderResult(
          candidate.provider,
          {
            ok: false,
            status,
            reason,
            reasonCode: error instanceof AiProviderError ? error.reasonCode : undefined,
          }
        );
        attempts.push({ provider: candidate.provider, model: candidate.model, ok: false, reason });

        // 🧾 ★ نقطة القياس (فشل) — **قبل** كل قرارات الـ fallback اللي
        //   تحت (break / exclude). لازم نسجّل المحاولة الفاشلة دي حتى لو
        //   الـ fallback وقف بعدها، وإلا هنشوف "المحاولة الأولى اللي نجحت"
        //   من غير أي دليل إن دي كانت المحاولة التانية.
        if (ctx) {
          await scheduleUsageRecording(() => recordAiUsage({
            userId: ctx.userId ?? null,
            feature: ctx?.feature ?? task,
            operationId: ctx.operationId,
            idempotencyKey: ctx.idempotencyKey,
            attemptNo,
            provider: candidate.provider,
            model: candidate.model,
            status: mapAttemptStatus(error),
            // ⚠️ units = 1 **للأدلة** — مش بيقف عند الفشل. Phase 5-C5
            //   هيقرر بعدين هل الفشل ده يُحتسب في billing ولا لأ. إحنا
//   بنسجّل إن المزوّد اتنادى فعلاً، وده هو القرار الفيصل.
            units: 1,
            latencyMs: Date.now() - startedAt,
            metadata: {
              path: "chat",
              source: ctx.source,
              attemptCount: attemptNo + 1,
              httpStatus: error instanceof AiProviderError ? error.status : null,
              reason,
            },
          }));
        }

        if (!(error instanceof AiProviderError)) throw error;
        if (!shouldTryNextCandidate(error)) break;
        // 401/403/503 = مشكلة التهيئة لهذا المزوّد بالذات —
        // نستبعده بالكامل فورًا ونكمّل على مزوّد مختلف فقط، بدون إعادة محاولة.
        if ([401, 403, 503].includes(error.status)) {
          excludedProviders.add(candidate.provider);
        }
      }
    }

    throw new AiRouteError(`All AI candidates failed for task \"${task}\".`, task, attempts);
  }

  async analyzeMedia(task: AiTaskType, input: AiMediaAnalysisRequest): Promise<AiChatResponse> {
    const providerName = this.getProviderName(task);
    const provider = this.providers[providerName] as AiMediaProvider | undefined;
    if (!provider?.analyzeMedia) {
      recordProviderResult(providerName, { ok: false, status: 503, reason: "media capability missing" });
      throw new Error(`AI provider \"${providerName}\" cannot analyze media.`);
    }
    try {
      const response = await provider.analyzeMedia(input);
      recordProviderResult(providerName, { ok: true });
      return response;
    } catch (error) {
      if (error instanceof AiProviderError) {
        recordProviderResult(providerName, { ok: false, status: error.status, reason: `HTTP ${error.status}` });
      }
      throw error;
    }
  }

  async generateImage(input: AiImageGenerationRequest): Promise<AiImageGenerationResponse> {
    const providerName = this.getProviderName("image_generation");
    const provider = this.providers[providerName] as AiImageProvider | undefined;
    if (!provider?.generateImage) {
      recordProviderResult(providerName, { ok: false, status: 503, reason: "image capability missing" });
      throw new Error(`AI provider \"${providerName}\" cannot generate images.`);
    }
    try {
      const response = await provider.generateImage(input);
      recordProviderResult(providerName, { ok: true });
      return response;
    } catch (error) {
      if (error instanceof AiProviderError) {
        recordProviderResult(providerName, { ok: false, status: error.status, reason: `HTTP ${error.status}` });
      }
      throw error;
    }
  }
}

export type MultiProviderConfig = {
  name: string;
  baseURL: string;
  apiKeyEnv: string;
  model: string;
};

export const AI_PROVIDERS: MultiProviderConfig[] = [
  { name: "groq", baseURL: "https://api.groq.com/openai/v1", apiKeyEnv: "GROQ_API_KEY", model: "qwen/qwen3.8-27b" },
  { name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKeyEnv: "OPENROUTER_API_KEY", model: "meta-llama/llama-3.3-70b-instruct" },
  { name: "mistral", baseURL: "https://api.mistral.ai/v1", apiKeyEnv: "MISTRAL_API_KEY", model: "mistral-small-latest" },
  { name: "together", baseURL: "https://api.together.xyz/v1", apiKeyEnv: "TOGETHER_API_KEY", model: "meta-llama/Llama-3.3-70B-Instruct-Turbo-Free" },
  { name: "cerebras", baseURL: "https://api.cerebras.ai/v1", apiKeyEnv: "CEREBRAS_API_KEY", model: "llama3.1-8b" },
  { name: "sambanova", baseURL: "https://api.sambanova.ai/v1", apiKeyEnv: "SAMBANOVA_API_KEY", model: "Meta-Llama-3.3-70B-Instruct" },
  { name: "fireworks", baseURL: "https://api.fireworks.ai/inference/v1", apiKeyEnv: "FIREWORKS_API_KEY", model: "accounts/fireworks/models/llama-v3p3-70b-instruct" },
  { name: "hyperbolic", baseURL: "https://api.hyperbolic.xyz/v1", apiKeyEnv: "HYPERBOLIC_API_KEY", model: "meta-llama/Llama-3.3-70B-Instruct" },
  { name: "deepinfra", baseURL: "https://api.deepinfra.com/v1/openai", apiKeyEnv: "DEEPINFRA_API_KEY", model: "meta-llama/Llama-3.3-70B-Instruct" },
  { name: "novita", baseURL: "https://api.novita.ai/v3/openai", apiKeyEnv: "NOVITA_API_KEY", model: "meta-llama/llama-3.3-70b-instruct" },
];

export async function completeChatWithProviderFallback(
  input: AiChatRequest,
  usage?: AiUsageContext
): Promise<AiChatResponse> {
  const ctx = usage ?? input.usage;
  for (const cfg of AI_PROVIDERS) {
    const apiKey = process.env[cfg.apiKeyEnv]?.trim();
    if (!apiKey) {
      console.warn(`[ai/fallback] skipping provider ${cfg.name}: missing ${cfg.apiKeyEnv}`);
      continue;
    }
    const startedAt = Date.now();
    try {
      const client = new OpenAI({ apiKey, baseURL: cfg.baseURL });
      type OpenAiChatMessages = Parameters<typeof client.chat.completions.create>[0]["messages"];
      const completion = await client.chat.completions.create({
        model: input.model ?? cfg.model,
        messages: input.messages as unknown as OpenAiChatMessages,
        temperature: input.temperature ?? 0.7,
      });
      const content = completion.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new AiProviderError("Empty response", 200, cfg.name as AiProviderName, "EMPTY_RESPONSE");
      }
      const response: AiChatResponse = {
        provider: cfg.name as AiProviderName,
        model: typeof completion.model === "string" ? completion.model : cfg.model,
        content,
        payload: completion as unknown as AiChatPayload,
        usage: {
          promptTokens: completion.usage?.prompt_tokens,
          completionTokens: completion.usage?.completion_tokens,
        },
      };
      if (ctx) {
        await scheduleUsageRecording(() =>
          recordAiUsage({
            userId: ctx.userId ?? null,
            feature: ctx.feature ?? "chat",
            operationId: ctx.operationId,
            idempotencyKey: ctx.idempotencyKey,
            attemptNo: 0,
            provider: cfg.name as AiProviderName,
            model: response.model,
            status: "completed",
            units: 1,
            promptTokens: response.usage?.promptTokens,
            completionTokens: response.usage?.completionTokens,
            latencyMs: Date.now() - startedAt,
            metadata: { path: "fallback", source: ctx.source },
          })
        );
      }
      return response;
    } catch (error) {
      if (ctx) {
        await scheduleUsageRecording(() =>
          recordAiUsage({
            userId: ctx.userId ?? null,
            feature: ctx.feature ?? "chat",
            operationId: ctx.operationId,
            idempotencyKey: ctx.idempotencyKey,
            attemptNo: 0,
            provider: cfg.name as AiProviderName,
            model: cfg.model,
            status: mapAttemptStatus(error),
            units: 1,
            latencyMs: Date.now() - startedAt,
            metadata: {
              path: "fallback",
              source: ctx.source,
              httpStatus: error instanceof AiProviderError ? error.status : null,
            },
          })
        );
      }
      continue;
    }
  }
  throw new AiProviderError("All AI providers failed", 503, "groq" as AiProviderName);
}


/**
 * 🆙 تفضيل الموديل حسب باقة المستخدم (server-side فقط).
 *
 * · بياخد أعلى إصدار **نشط** من السجل الموحّد `magic-editions.ts`.
 *   حاليًا: Free/Basic ⇒ V1، وPro/Ultra ⇒ V2 (Gemini).
 *   V3 planned مش بيدخل في Routing لحد ما eval يفعّله.
 * · المرشح بيتاخد مبنيًا من `routeCandidates("explain")` عشان ينزل بنفس
 *   فحص التهيئة/الصحة/القدرات — مش بيتبني يدويًا.
 * · لو الإصدار غير متاح أو غير صحي، الـ helper بيرجع القائمة كما هي.
 */
export function withTierChatPreference(
  task: AiTaskType,
  candidates: RouteCandidate[],
  tier: "free" | "basic" | "pro" | "ultra",
): RouteCandidate[] {
  if (task !== "chat") return candidates;
  const edition = magicEditionForPlan(tier);
  // V1 هو الافتراضي الأصلي — مفيش حقن.
  if (!edition || edition.id === "v1") return candidates;
  const preferred = routeCandidates("explain").find((c) => c.model === edition.modelId);
  if (!preferred) return candidates;
  const rest = candidates.filter((c) => c.model !== edition.modelId);
  return [preferred, ...rest];
}
