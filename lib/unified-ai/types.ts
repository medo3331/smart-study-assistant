/**
 * Unified AI Architecture — Phase 8 (On Top, No Deletion Yet)
 *
 * User-facing: ONE interface (Magic chat/upload) — agent picker hidden.
 * Behind the scenes: Magic OCR + AgentRouter + 11 backends + AI Coach context.
 *
 * Design preserved:
 *   User Image → Magic Upload/OCR → Text + Metadata → AgentRouter → Best Agent
 *
 * Nothing deleted (AIHub / AgentLauncher stay until verification complete).
 */

import type { AiUsageContext } from "@/lib/ai/usage-context";

/** دور محادثة واحد — أضيق من ChatTurn العام (بدون nullables) للبناء النظيف. */
export interface UnifiedChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface UnifiedAIInput {
  prompt: string;
  imageInput?: File | unknown;     // from Magic upload button (existing)
  fileInput?: File | unknown;      // PDF / docx / text
  context?: Record<string, unknown>; // profile, role, field, level, progress
  language?: "ar" | "en" | "mixed";
  // Phase H: explicit task/model — server validates; client cannot bypass policy
  task?: string;  // optional AiTaskType for routing; if omitted defaults to "chat"
  model?: string; // optional model id; if provided server checks entitlement BEFORE reserve
  /** Magic edition — server-side only، بيتحدد من باقة المستخدم في الـ route. */
  edition?: "v1" | "v2" | "v3";
  // Unified brain: server-built system prompt (persona + student context + study facts).
  // Built server-side only — client must never send it.
  system?: string;
  /**
   * 🎯 Phase 3.3 — درجة الحرارة حسب استراتيجية التدريس (server-side فقط):
   * الـ route بيحسبها من selectStrategy عبر temperatureForStrategy
   * (0.25 للحساب/الكود، 0.7 افتراضي). العميل لا يرسلها — الـ route هو
   * اللي يبني input، فمافيش أي مسار من الـ body لهذا الحقل.
   */
  temperature?: number;
  /**
   * ⏱ مهلة نداء المزوّد الأساسي بالمللي ثانية (server-side فقط).
   * الافتراضي القديم 25s كان بيوصل قبل ما الاستدلال على سياق كبير
   * (محاضرة 48k حرف) يخلص ⇒ 408 من المزوّد ⇒ 504 للطالب.
   * الـ route بيبعت 90s للمحادثة الرئيسية (تحت سقف 300s من maxDuration).
   */
  timeoutMs?: number;
  /**
   * 🗃️ P-Cache — نص مستخرج مسبقًا من كاش المرفقات (نفس checksum لنفس
   * المستخدم). موجود ⇒ استخراج الملف (OCR/رؤية) بيتخطى خالص والاستدلال
   * يبدأ فورًا. server-side فقط — العميل لا يرسل شيئًا.
   */
  preExtractedText?: string;
  /**
   * 🔭 سقوف صفحات الرؤية حسب الباقة (server-side فقط — الـ route بيحسبها
   * من `resolveServiceTier`): pro/ultra بيترفعوا عن الافتراضي.
   */
  visionMaxPages?: number;
  visionPrimaryMaxPages?: number;
  /**
   * 🧠 ذاكرة المحادثة — أدوار المحادثة الحالية من `chat_messages` (server-side فقط).
   *
   * ⚠️ **ليه:** UnifiedChat بيبعت آخر رسالة بس، و`unifiedAI` كان بيبنى
   *   `[system, user]` من غير أي سجل — فالموديل كان بي«نسى»رسالة قبلها
   *   («الملف اللي لسه بتعمله»). السجل بيتقري من الداتابيز في الـ route
   *   ويتمرّر هنا — العميل لا يرسله ولا يعدّله.
   */
  history?: UnifiedChatTurn[];
  /**
   * 🧾 Phase 5-C5 — shadow usage context.
   *
   * ⚠️ **السبب:** `/api/unified-ai` كان بيتنادى `callGroqWithModel` مباشرة،
   *   من غير ما يمرّ على `routing.ts` — فمافيش أي سطر usage بيتسجّل. ده
   *   كان hole حقيقي في الـ coverage matrix، مش مجرد مسار ناقص.
   *
   * 🔑 الهوية (operationId / idempotencyKey) بتتولّد **مرة واحدة** في
   *   الـ route عبر `resolveUsageRequestContext` وبتتنقّل لجوه، فالمحاولات
   *   بتتبع بعض. `unifiedAI` **مابيولّدش** هوية جديدة من عنده.
   */
  usage?: AiUsageContext;

  /**
   * ⚡ البث الحقيقي — callback يستقبل كل جزء نصي من الموديل لحظة وصوله.
   *
   * ⚠️ **ليه:** بدون streaming الطالب بينتظر 15-30 ثانية في فراغ قبل أول
   *   حرف. الـ callback اتنادى بالترتيب بأجزاء الدلتا من المزوّد (Groq SSE)
   *   — بيتمرّر للنداء الأساسي **فقط**، مش الـ fallback chain (الـ fallback
   *   بيفضل non-streamed عشان بسيطية إعادة المحاولة).
   *   المسار المسؤول عن العرض (route.ts) بيعمل filter على الأسوار فالمخفي
   *   مش بيوصله أصلاً.
   */
  onDelta?: (delta: string) => void;
}

/**
 * 💰 محاولة مزوّد واحدة كما رآها المحرك — للتسوية الفعلية (Phase 4).
 * بترجع مع النتيجة عشان الراوت يوازن الحجز مع الاستهلاك الحقيقي
 * عبر settleUnifiedAiUsage بدل الخصم الثابت.
 */
export interface UnifiedUsageAttempt {
  provider: string;
  model: string;
  ok: boolean;
  promptTokens?: number | null;
  completionTokens?: number | null;
  error?: string;
}

export interface UnifiedAIResult {
  ok: boolean;
  agentUsed: string;              // which agent router selected (hidden from user display, used for logging/debug)
  answer: string;                 // final response
  /**
   * 💰 التسوية الفعلية — محاولات المزوّد الحقيقية (الأساسية + الـfallback).
   * موجودة في النجاح فقط؛ الفشل بيرجّع الحجز كاملًا فما يحتاجش تسوية.
   */
  usageReport?: { attempts: UnifiedUsageAttempt[] };
  extractedText?: string;         // OCR result (if image)
  metadata?: {
    ocrEngine?: 1 | 3;
    confidence?: "high" | "medium" | "low";
    languageDetected?: "ar" | "en" | "mixed";
    imageProcessed?: boolean;
    visionUsed?: boolean;
    visionFallback?: boolean;
    edition?: "v1" | "v2" | "v3";
  };
  reasoning?: string;             // why router chose this agent (for debug / coach context)
  /**
   * 📡 التوصيل التدريجي — الإجابة اكتملت جزئيًا والموديل لوّم بـ `[[متابعة]]`.
   *
   * 💡 **ليه:** الشرح الطويل في رد واحد بياخد توكنز كتير (TPM) ووقت تفكير طويل
   *   فيضرب حدود المزوّد المجاني (429) أو مهلة الدالة. بتقسيم الشرح لأجزاء
   *   متتالية، كل طلب صغير وسريع — والواجهة تعرض جزء جزء ورا بعض.
   */
  hasMore?: boolean;
  error?: string;
  code?: string;
  errorCode?: string;
  /**
   * 📊 معلومات الكوتا عندما يكون الفشل بسبب استنفاد الكوتا الأسبوعية (QUOTA_EXCEEDED).
   * تُستخدم من الواجهة لعرض remainingUnits / remainingRequests / resetAt للعميل.
   */
  quotaInfo?: {
    resetAt: string | null;
    remainingUnits: number | undefined;
    remainingRequests: number | undefined;
  };
  /** When PDF extraction fails, frontend shows specific message. */
}

export interface AgentRouterDecision {
  agentId: string;
  confidence: number;             // 0-1
  reason: string;                 // short explanation
  requiresOcr?: boolean;
  requiresVision?: boolean;       // if diagram/graph — future Phase 9
}
