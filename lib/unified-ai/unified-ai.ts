/**
 * UnifiedAI — REAL INFERENCE (not stub)
 *
 * Flow (verified):
 *   prompt + attachments
 *     → extractTextFromFile (Magic OCR — lib/extract-text.ts) if file/image
 *     → routerSelectAgent (hidden) → ONE agent
 *     → Groq provider (openai/gpt-oss-120b — verified HTTP 200 + Arabic answer)
 *     → real model response → answer
 *
 * Rules enforced:
 *   ⚠️ No mock / demo / hardcoded answers.
 *   ⚠️ Provider failure → controlled JSON error (no fake answer).
 *   ⚠️ Router choice logged server-side only; never shown as picker to user.
 *   ⚠️ OCR failure → continue with prompt only (resilient), log low confidence.
 */
import type { UnifiedAIInput, UnifiedAIResult, UnifiedUsageAttempt, UnifiedChatTurn } from "./types";
import { routerSelectAgent } from "./router";
import { extractTextFromFile, ExtractError } from "../extract-text";
import { GeminiProvider } from "../ai/gemini";
import { OpenRouterProvider } from "../ai/openrouter";
import { NvidiaProvider } from "../ai/nvidia";
import { detectFileKind } from "../extract-text";
import { selectModelForTask, getModelCapability } from "../ai/capabilities";
import { DIAGRAM_GUIDELINES } from "@/lib/ai/prompt-engine";
import { recordAiUsage, type UsageStatus } from "@/lib/ai/usage-accounting";
import { scheduleUsageRecording } from "@/lib/ai/usage-scheduler";
import type { AiUsageContext } from "@/lib/ai/usage-context";
import { MODEL_REGISTRY } from "@/lib/ai/models";
import { untrustedEnvelope } from "@/lib/ai/prompt-architecture";
import { resolveLanguage, detectHistoryLanguage } from "@/lib/ai/understanding";
import { AiProviderError } from "@/lib/ai/types";
import type { AiChatRequest, AiProviderName } from "@/lib/ai/types";
import {
  refundWeeklyModelQuota,
  reserveWeeklyModelQuota,
  settleWeeklyModelQuota,
  weeklyQuotaIdempotencyKey,
} from "@/lib/ai/weekly-model-quota";

// Groq adapter — verified working (key from env, HTTP 200)
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

// ═══ التوصيل التدريجي — شرح طويل على أجزاء بدل رد واحد ضخم ═══
// 💡 **ليه:** الرد الواحد الطويل بياخد توكنز كتير (TPM) ووقت تفكير طويل —
//    فبيضرب حدود المزوّد المجاني (429) أو مهلة الدالة (maxDuration 60s).
//    بتقسيم الشرح لأجزاء، كل طلب صغير وسريع والواجهة تعرض جزء جزء ورا بعض.
export const CONTINUE_MARKER = "[[متابعة]]";
// 🏗️ Phase 3.2 — مُصدَّر: الـ routes بتمرره جوه التجميع (Zone 1 عبر
//    segmentationDirective) بدل ما المحرك يلصقه بعد Zone البيانات،
//    والمحرك بيتحقق من وجوده قبل الإلحاح (منع التكرار).
export const SEGMENTATION_DIRECTIVE = `تقسيم الردود الطويلة (مهم جدًا): لو الإجابة محتاجة شرح طويل — شرح درس أو محاضرة كاملة أو مراجعة مطوّلة — لا تخرج كل شيء في رد واحد. قدّم الجزء الأول فقط بعمق ووضوح (نحو 300–500 كلمة)، ثم اختمه بسطر منفرد يحتوي فقط: ${CONTINUE_MARKER} وسيُطلب منك التكملة تلقائيًا في رد تالٍ. إذا اكتملت الإجابة فعلًا فلا تضع العلامة إطلاقًا.`;

// 💡 ميزانية إجمالية لسجل المحادثة — 12 دور × 3000 حرف = 36k حرف كانت بتسحب
//    الـ prompt بعيد عن حدود TPM للموديلات المجانية (سبب رئيسي للـ 429 في الشرح الطويل).
const HISTORY_TOTAL_BUDGET = 9000;
const HISTORY_TURN_CAP = 3000;

// 📦 خطأ 413 — «Request too large … TPM: Limit N, Requested M»
//
// ⚠️ **ليه مش مجرد fallback:** الحد ده على **الحمولة** (عدد التوكنز في الطلب)،
//    مش على المزوّد — فإعادة نفس الطلب على موديل تاني هتفشل بنفس الطريقة.
//    الحل الحقيقي: تقليص تكيفي للحمولة (سجل المحادثة → الـ system → الرسالة)
//    ورسالة خطأ توضّح للطالب إن الرسالة/الملف أطول من الحد المسموح.
const CHARS_PER_TOKEN_ESTIMATE = 3; // تقدير محافظ للعربية (~2.5–3.5 حرف/توكن)

/** آخر حد توكنز معروف من رد 413 — بيتستخدم في الفحص المسبق للطلبات الجاية. */
let lastKnownTokenLimit = 0;

interface PayloadBudget {
  /** ميزانية سجل المحادثة بالحروف (0 = بلا سجل). */
  historyTotal: number;
  /** سقف الدور الواحد بالحروف. */
  historyTurn: number;
  /** سقف الـ system prompt بالحروف. */
  systemMax: number;
  /** سقف الرسالة بالحروف. */
  promptMax: number;
}

/** مستويات التقليص — كل مستوى أصغر من اللي قبله. المستوى 0 هو السلوك الكامل. */
const PAYLOAD_SHRINK_LEVELS: PayloadBudget[] = [
  { historyTotal: HISTORY_TOTAL_BUDGET, historyTurn: HISTORY_TURN_CAP, systemMax: Number.POSITIVE_INFINITY, promptMax: Number.POSITIVE_INFINITY },
  { historyTotal: 4000, historyTurn: 1500, systemMax: 12000, promptMax: 24000 },
  { historyTotal: 1500, historyTurn: 800, systemMax: 6000, promptMax: 12000 },
  { historyTotal: 0, historyTurn: 0, systemMax: 4000, promptMax: 8000 },
];

/** قصّ نص طويل مع الإبقاء على البداية والنهاية (السؤال أولًا + التعليمات آخرًا). */
function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.max(0, Math.floor(max * 0.7));
  const tail = Math.max(0, max - head - 40);
  return `${text.slice(0, head)}\n…[تم اختصار جزء من النص لأنه أطول من الحد المسموح]…\n${text.slice(text.length - tail)}`;
}

/** قراءة حدود 413 من نص رد Groq: «Requested 9598 … Limit 8000». */
function parseGroqLimit(detail: string): { requestedTokens?: number; limitTokens?: number } {
  const requested = /Requested\s+(\d+)/i.exec(detail);
  const limit = /Limit\s+(\d+)/i.exec(detail);
  return {
    requestedTokens: requested ? Number(requested[1]) : undefined,
    limitTokens: limit ? Number(limit[1]) : undefined,
  };
}

/** رسالة 413 النهائية — بتوضّح للطالب المشكلة الحقيقية (الرسالة/الملف طويل). */
function payloadTooLargeMessage(info: { requestedTokens?: number; limitTokens?: number } | null): string {
  const nums =
    info?.requestedTokens && info?.limitTokens
      ? ` (حجم الطلب حوالي ${info.requestedTokens} توكن والحد المسموح ${info.limitTokens})`
      : "";
  return `رسالتك أو الملف المرفق أطول من الحد المسموح للموديل${nums}. جرّب تقصّر رسالتك، أو قسّم الملف لأجزاء أصغر، أو ابدأ محادثة جديدة.`;
}

/**
 * 🛡️ سلسلة fallback من MODEL_REGISTRY — ممنوع hard-code موديلات خارج السجل.
 *
 * 💡 **ليه:** عند 429 من موديل Groq الأساسي، نفس المزوّد عنده موديل تاني في
 *    سلة rate-limit منفصلة (gpt-oss-20b)، وعند إنهاك Groq كله NVIDIA متاح.
 *    كل المرشحين من السجل + متحقَّق منهم حيًّا (بروب VALID) + freeEndpoint فقط.
 */
type UnifiedFallbackProvider = "groq" | "nvidia" | "openrouter";

function modelFallbackChain(primary: string): Array<{ provider: UnifiedFallbackProvider; model: string }> {
  const primaryDef = MODEL_REGISTRY.find((m) => m.id === primary);
  const primaryProvider = primaryDef?.provider;
  const sameProviderChain: Array<{ provider: UnifiedFallbackProvider; model: string }> = [];
  const crossChain: Array<{ provider: UnifiedFallbackProvider; model: string }> = [];

  const hasTextCapability = (model: (typeof MODEL_REGISTRY)[number]) =>
    model.enabled && model.freeEndpoint && model.capabilities.includes("text") && !model.capabilities.includes("vision");
  const hasKey = (provider: UnifiedFallbackProvider) => {
    if (provider === "groq") return Boolean(process.env.GROQ_API_KEY?.trim());
    if (provider === "nvidia") return Boolean(process.env.NVIDIA_API_KEY?.trim());
    return Boolean(process.env.OPENROUTER_API_KEY?.trim());
  };
  const addProvider = (target: Array<{ provider: UnifiedFallbackProvider; model: string }>, provider: UnifiedFallbackProvider) => {
    if (!hasKey(provider)) return;
    for (const model of MODEL_REGISTRY) {
      if (model.provider === provider && hasTextCapability(model)) {
        const candidate = { provider, model: model.id };
        if (model.id !== primary && !target.some((item) => item.provider === provider && item.model === model.id)) {
          target.push(candidate);
        }
      }
    }
  };

  if (primaryProvider === "groq" || primaryProvider === "nvidia" || primaryProvider === "openrouter") {
    addProvider(sameProviderChain, primaryProvider);
  }
  const crossProviders: UnifiedFallbackProvider[] = primaryProvider === "groq"
    ? ["nvidia", "openrouter"]
    : primaryProvider === "nvidia"
      ? ["groq", "openrouter"]
      : primaryProvider === "openrouter"
        ? ["groq", "nvidia"]
        : ["groq", "nvidia", "openrouter"];
  for (const provider of crossProviders) addProvider(crossChain, provider);

  // سلسلة مختصرة: بديل واحد من نفس المزوّد + بديل عبري واحد (بدل 3 بدائل)
  // ⇒ أقصى 3 نداءات مزوّد إجمالًا مع الإبقاء على عبور المزوّدات عند انهيار Groq.
  return [...sameProviderChain.slice(0, 1), ...crossChain].slice(0, 2);
}

/** مهلة صريحة للمزوّدات اللي لا تدعم AbortSignal جوه adapter الخاص بها. */
async function withAttemptTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * ⚡ بث موحّد لكل المزوّدات اللي ليها adapter في lib/ai/streaming.ts
 * (Groq / NVIDIA / OpenRouter / Gemini). يُحمَّل عند الطلب فقط لما يكون
 * onDelta موجود عشان مسار غير البث ما يدفعش تكلفة استيراد مكتبات إضافية.
 * يرجّع نفس شكل نتيجة completeChat عشان بقية المسار (usage/settlement) ما يتغيرش.
 */
async function streamWithAdapter(opts: {
  provider: "nvidia" | "openrouter" | "gemini";
  model: string;
  messages: AiChatRequest["messages"];
  maxTokens: number;
  timeoutMs: number;
  onDelta: (delta: string) => void;
}): Promise<{ content: string; model: string; usage?: { promptTokens?: number; completionTokens?: number } }> {
  const { streamingAdapterFor } = await import("@/lib/ai/streaming");
  const adapter = streamingAdapterFor(opts.provider);
  if (!adapter) throw new Error(`No streaming adapter for ${opts.provider}`);
  let content = "";
  let reportedModel = opts.model;
  let usage: { promptTokens?: number; completionTokens?: number } | undefined;
  const run = async () => {
    for await (const chunk of adapter.streamChat({
      model: opts.model,
      messages: opts.messages,
      maxTokens: opts.maxTokens,
      timeoutMs: opts.timeoutMs,
      retryOnRateLimit: false,
    })) {
      if (chunk.type === "text") {
        content += chunk.value;
        try { opts.onDelta(chunk.value); } catch { /* callback العميل غير حرج */ }
      } else if (chunk.type === "end") {
        reportedModel = chunk.model || reportedModel;
        if (chunk.usage) usage = chunk.usage;
      }
    }
  };
  await withAttemptTimeout(run(), opts.timeoutMs, opts.provider);
  return { content, model: reportedModel, usage };
}

export async function callGroqWithModel(
  prompt: string,
  model: string,
  _language: string = "ar",
  system?: string,
  usage?: AiUsageContext,
  history?: UnifiedChatTurn[],
  timeoutMs: number = 25000,
  onDelta?: (delta: string) => void,
  /** عدّاد محاولات مشترك على مستوى unifiedAI كلها — شوف recordAttempt. */
  attemptSeq?: { n: number },
  /** Phase 3.3 — درجة الحرارة حسب الاستراتيجية (0.25 للحساب/الكود). الافتراضي 0.7. */
  temperature: number = 0.7
): Promise<{ ok: true; content: string; model: string; finishReason?: string; promptTokens?: number; completionTokens?: number } | { ok: false; error: string; rateLimited?: boolean; payloadTooLarge?: boolean; requestedTokens?: number; limitTokens?: number }> {
  const key = process.env.GROQ_API_KEY || "";
  if (!key) return { ok: false, error: "AI provider temporarily unavailable." };

  // ًںŒگ Language handling: honour the requested language instead of discarding it.
  //    القسم العربي للسؤال الإنجليزي التعليمي فقط — الدردشة العادية ترد بلغتها مباشرة.
  const langDirective =
    _language === "ar"
      ? "اللغة: رد بنفس لغة رسالة الطالب. لو سأل بالعربية، رد بالعربية فقط بدون أي قسم إضافي. لو سأل بالإنجليزية سؤال تعليمي (شرح/حل/مفهوم)، جاوب بالإنجليزية أولاً ثم أضف في النهاية قسم قصير بعنوان «الملخص بالعربية». الدردشة العادية القصيرة (تحية/شكر/كلام اجتماعي) فرد بلغتها مباشرة بدون أي قسم ملخص أبدًا."
      : _language === "en"
        ? "Respond in the student's language. Educational questions in English get an English answer followed by a short Arabic summary section titled «الملخص بالعربية». Casual short chat (greetings, thanks) is answered in its own language with no summary section."
        : "";
  const fullSystem = [langDirective, system]
    .filter((s) => typeof s === "string" && s.trim().length > 0)
    .join("\n\n");

  // ًں§¾ Phase 5-C5: نقطة القياس عند حدّ المزوّد الحقيقي.
  //
  // âڑ ï¸ڈ **ليه هنا بالذات؟** دي أول (وآخر) نقطة فيها نداء شبكة للمزوّد.
  //    أي try/catch بيرجع من فوق الـ fetch = صفر قياس.
  //
  // âڑ ï¸ڈ **مفيش streaming في المسار ده** — `fetch` بيرجّع الرد كامل و
  //    `await res.json()` بيستهلكه قبل ما التسجيل ينفّذ. فمافيش خطر
  //    الـ "بعد ما الـ stream يتقفل" اللي حذّر منه C4.1: احنا **جوه**
  //    الكود المتزامن، مش على `onFinish`.
  const startedAt = Date.now();

  type GroqAttempt =
    | { ok: true; content: string; model: string; finishReason?: string; promptTokens?: number; completionTokens?: number }
    | {
        ok: false;
        error: string;
        rateLimited?: boolean;
        payloadTooLarge?: boolean;
        requestedTokens?: number;
        limitTokens?: number;
      };

  /**
   * 🔢 عدّاد محاولات مشترك على مستوى unifiedAI كلها (الأساسي + الـfallback).
   *
   * ⚠️ **ليه مش 0 ثابت:** مفتاح التفرد في `ai_usage_events` هو
   *   `(user_id, idempotency_key, attempt_no)` مع ignoreDuplicates — لو
   *   كل محاولة اتسجّلت بـ attemptNo=0، نجاح الـfallback كان بيتعارض مع
   *   فشل الأساسي وبيترمى بصمت ⇒ الداشبورد بيقول «فشل» لطلب لمسته الطالب.
   *   أول محاولة ناجحة بتفضل 0 (عقد C5).
   */
  const recordAttempt = async (
    status: UsageStatus,
    tokens?: { prompt?: number; completion?: number },
    attemptProvider: string = "groq",
    attemptModel: string = model
  ) => {
    if (!usage) return;
    await scheduleUsageRecording(() =>
      recordAiUsage({
        userId: usage.userId ?? null,
        feature: usage.feature ?? "chat",
        operationId: usage.operationId,
        idempotencyKey: usage.idempotencyKey,
        attemptNo: attemptSeq ? attemptSeq.n++ : 0,
        provider: attemptProvider as "groq",
        model: attemptModel,
        status,
        units: 1,
        promptTokens: tokens?.prompt ?? null,
        completionTokens: tokens?.completion ?? null,
        latencyMs: Date.now() - startedAt,
        metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
      }),
    );
  };

  // 🤎 ميزانية إجمالية لسجل المحادثة: بناخد الأدوار من الآخر (الأحدث أمهم)
  //    لحد ما نمللئ الميزانية. من غيرها 12 دور × 3000 حرف = 36k حرف
  //    كانوا بيضربوا حدود TPM للموديلات المجانية → 429 في الشرح الطويل.
  //    📦 على 413 بنعيد البناء بمستوى تقليص أصغر (شوف PAYLOAD_SHRINK_LEVELS).
  const buildMessages = (turns: UnifiedChatTurn[] | undefined, budget: PayloadBudget) => {
    const picked: UnifiedChatTurn[] = [];
    let used = 0;
    const list = turns ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const len = Math.min(list[i].content.length, budget.historyTurn);
      if (picked.length > 0 && used + len > budget.historyTotal) break;
      picked.unshift({ role: list[i].role, content: list[i].content.slice(0, budget.historyTurn) });
      used += len;
    }
    return [
      ...(fullSystem ? [{ role: "system", content: fullSystem.slice(0, budget.systemMax) }] : []),
      ...picked.map((t) => ({ role: t.role, content: t.content })),
      { role: "user", content: truncateMiddle(prompt, budget.promptMax) },
    ];
  };

  /** تقدير توكنز الطلب عند مستوى تقليص معيّن (للفحص المسبق ضد حد TPM المعروف). */
  const estimatePayloadTokens = (budget: PayloadBudget): number => {
    const historyChars = buildMessages(history, budget)
      .reduce((sum, m) => sum + m.content.length, 0);
    return Math.ceil(historyChars / CHARS_PER_TOKEN_ESTIMATE) + 2048; // +2048 = max_tokens
  };

  /** مستوى البداية: لو عندنا حد TPM معروف من 413 سابق، نبدأ من أول مستوى يتسع له الطلب. */
  const pickInitialLevel = (): number => {
    if (lastKnownTokenLimit <= 0) return 0;
    for (let i = 0; i < PAYLOAD_SHRINK_LEVELS.length; i++) {
      if (estimatePayloadTokens(PAYLOAD_SHRINK_LEVELS[i]) <= lastKnownTokenLimit) return i;
    }
    return PAYLOAD_SHRINK_LEVELS.length - 1;
  };

  /**
   * 🛡️ محاولة Groq واحدة مع إعادة محاولة على 429 — الحدود دقيقة-دقيقة،
   *    وانتظار قصير (Retry-After) كتير بيحلها من غير ما نحرق مرشّح
   *    الـ fallback. الـ timeout خطأ مكلّف زمنيًا — مفيش retry عليه.
   *
   * 📦 وعلى 413 (الحمولة أكبر من حد TPM): بنقلّص الحمولة لمستوى أدنى
   *    ونجرّب على **نفس** الموديل — إعادة نفس الطلب أو تغيير الموديل
   *    مش هيحلّا لأن الحد على التوكنز نفسها.
   */
  const attemptGroq = async (groqModel: string): Promise<GroqAttempt> => {
    let lastPayload: { requestedTokens?: number; limitTokens?: number } | null = null;
    const startLevel = pickInitialLevel();
    for (let level = startLevel; level < PAYLOAD_SHRINK_LEVELS.length; level++) {
      const budget = PAYLOAD_SHRINK_LEVELS[level];
      const messages = buildMessages(history, budget);
      let exhausted429 = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
        // ⚡ البث الحقيقي — لما onDelta موجود بنطلب stream من المزوّد ونوزّع
        //    الدلتا لحظة وصولها. الـ fallback chain بيفضل non-streamed.
        const streaming = typeof onDelta === "function";
        const res = await fetch(GROQ_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: groqModel,
            messages,
            temperature,
            // 2048 بدل 1200 — المخططات (Mermaid) والردود الطويلة محتاجة مساحة
            // (قرار Phase 3: بدون رفع — دراسة ميزانية إخراج تكيفية لاحقًا).
            max_tokens: 2048,
            ...(streaming ? { stream: true, stream_options: { include_usage: true } } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          console.error("Groq error", res.status, detail.slice(0, 200));
          // 📦 413 — الطلب أكبر من حد TPM للموديل: قلّص الحمولة وجرّب تاني
          //    على نفس الموديل (تغيير الموديل مايحلّش حد التوكنز).
          if (res.status === 413) {
            const info = parseGroqLimit(detail);
            if (info.limitTokens && info.limitTokens > 0) lastKnownTokenLimit = info.limitTokens;
            lastPayload = info;
            await recordAttempt("failed_no_response", undefined, "groq", groqModel);
            console.warn(
              `[UnifiedAI] 413 payload too large on ${groqModel} — shrinking payload (level ${level} → ${level + 1})`,
              info
            );
            exhausted429 = false;
            break; // من حلقة المحاولات — انتقل لمستوى تقليص أعلى
          }
          if (res.status === 429 && attempt === 0) {
            const rawRetry = res.headers.get("retry-after");
            const parsed = rawRetry === null ? NaN : Number(rawRetry);
            const delayMs = Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed * 1000, 6000) : 2500;
            await new Promise((r) => setTimeout(r, delayMs));
            exhausted429 = true;
            continue;
          }
          await recordAttempt("failed_no_response", undefined, "groq", groqModel);
          // تمييز رفض استدعاء أداة مُحَال (tool_use_failed) — السبب الأشهر: مستوى
          // في الـ system prompt بيحرّض على أداة مش مسجّلة، فالموديل بتخيّل تدعية.
          // الرسالة للعميل تفضل عامة بدون حقن رد المزوّد الخام (تجنّب تسريب).
          const toolHallucination = res.status === 400 && /tool[_ ]choice|tool_use_failed|called a tool/i.test(detail);
          return {
            ok: false,
            error: toolHallucination
              ? "AI provider rejected an invalid tool call. Please try again."
              : "AI provider temporarily unavailable. Please try again.",
            rateLimited: res.status === 429,
          };
        }
        if (streaming) {
          // ⚡ SSE parsing — الأسطر بصيغة «data: {...}» وتقفيل «[DONE]».
          //    الدلتا بتتبعت للـ callback، والنص الكامل بيتجمّع للرد النهائي،
          //    والـ usage بيجي في آخر chunk (include_usage).
          const reader = res.body?.getReader();
          if (!reader) {
            await recordAttempt("failed_no_response", undefined, "groq", groqModel);
            return { ok: false, error: "AI request failed. Please try again." };
          }
          const decoder = new TextDecoder();
          let buffer = "";
          let content = "";
          let finishReason = "";
          let tokens: { prompt?: number; completion?: number } | undefined;
          let done = false;
          while (!done) {
            const { value, done: rdDone } = await reader.read();
            if (rdDone) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith("data:")) continue;
              const payload = trimmed.slice(5).trim();
              if (payload === "[DONE]") { done = true; break; }
              let chunk: {
                choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
                usage?: { prompt_tokens?: number; completion_tokens?: number };
              } | null = null;
              try {
                chunk = JSON.parse(payload);
              } catch {
                continue; // chunk ناقص/مش UTF-8 كامل — بنستنى الجزء الجاي
              }
              const deltaText = chunk?.choices?.[0]?.delta?.content;
              if (typeof deltaText === "string" && deltaText.length > 0) {
                content += deltaText;
                try { onDelta(deltaText); } catch { /* callback العميل مافيهوش تأثير على المزوّد */ }
              }
              const fr = chunk?.choices?.[0]?.finish_reason;
              if (typeof fr === "string" && fr) finishReason = fr;
              if (chunk?.usage) {
                tokens = { prompt: chunk.usage.prompt_tokens, completion: chunk.usage.completion_tokens };
              }
            }
          }
          await reader.cancel().catch(() => {});
          if (!content.trim()) {
            await recordAttempt("failed_after_response", undefined, "groq", groqModel);
            return { ok: false, error: "AI returned an empty response. Please try again." };
          }
          await recordAttempt("completed", tokens, "groq", groqModel);
          return { ok: true, content, model: groqModel, finishReason: finishReason || undefined };
        }
        const data = await res.json().catch(() => null);
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
          await recordAttempt("failed_after_response", undefined, "groq", groqModel);
          return { ok: false, error: "AI returned an empty response. Please try again." };
        }
        await recordAttempt("completed", {
          prompt: data?.usage?.prompt_tokens,
          completion: data?.usage?.completion_tokens,
        }, "groq", groqModel);
        return {
          ok: true,
          content,
          model: groqModel,
          finishReason: String(data?.choices?.[0]?.finish_reason ?? ""),
          // للقياس الفعلي — نداءات Understanding بتمر من هنا من غير usage events.
          promptTokens: data?.usage?.prompt_tokens,
          completionTokens: data?.usage?.completion_tokens,
        };
      } catch (e: unknown) {
        console.error("Groq exception:", e instanceof Error ? e.message : String(e));
        await recordAttempt("failed_no_response", undefined, "groq", groqModel);
        return { ok: false, error: "AI request failed. Please try again." };
      }
      }
      // 429 مرتين على نفس المستوى — الموديل مزدحم فعلًا وتقليص الحمولة مش هيفيد.
      if (exhausted429) {
        return { ok: false, error: "AI provider temporarily unavailable. Please try again.", rateLimited: true };
      }
    }
    // 📦 نفدت مستويات التقليص كلها والطلب لسه أكبر من الحد — رسالة واضحة للطالب.
    return {
      ok: false,
      error: payloadTooLargeMessage(lastPayload),
      payloadTooLarge: true,
      requestedTokens: lastPayload?.requestedTokens,
      limitTokens: lastPayload?.limitTokens,
    };
  };

  return attemptGroq(model);
}

/**
 * 🔄 محاولة NVIDIA كـ fallback عابر المزوّدين — لما Groq كله مشغول (429).
 * نفس ترتيب الرسائل ونفس **الميزانية الإجمالية** لسجل المحادثة اللي يستخدمها
 * مسار Groq (كان بيطبّق سقف الدور بس — فمشكلة الـ 36k حرف كانت ترجع عبره).
 * وبيسجّل usage زي أي محاولة مزوّد — نجاحه كان غير مرئي في القياس خالص.
 */
async function attemptNvidiaFallback(
  prompt: string,
  model: string,
  _language: string,
  system?: string,
  history?: UnifiedChatTurn[],
  usage?: AiUsageContext,
  attemptSeq?: { n: number },
  timeoutMs: number = 25_000,
  onDelta?: (delta: string) => void
): Promise<{ ok: true; content: string; model: string; finishReason?: string; promptTokens?: number; completionTokens?: number } | { ok: false; error: string }> {
  const startedAt = Date.now();
  // 🤎 نفس ميزانية buildMessages: الأدوار من الآخر (الأحدث أهم) حتى الميزانية.
  const picked: UnifiedChatTurn[] = [];
  let used = 0;
  const list = history ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const len = Math.min(list[i].content.length, HISTORY_TURN_CAP);
    if (picked.length > 0 && used + len > HISTORY_TOTAL_BUDGET) break;
    picked.unshift({ role: list[i].role, content: list[i].content.slice(0, HISTORY_TURN_CAP) });
    used += len;
  }
  const messages: AiChatRequest["messages"] = [
    ...(system ? [{ role: "system" as const, content: system }] : []),
    ...picked.map((t) => ({ role: t.role as "user" | "assistant", content: t.content })),
    { role: "user" as const, content: prompt },
  ];
  try {
    const res = onDelta
      ? await streamWithAdapter({ provider: "nvidia", model, messages, maxTokens: 2048, timeoutMs, onDelta })
      : await withAttemptTimeout(new NvidiaProvider().completeChat({ model, messages, maxTokens: 2048 }), timeoutMs, "NVIDIA");
    if (usage) {
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? "chat",
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo: attemptSeq ? attemptSeq.n++ : 0,
          provider: "nvidia",
          model,
          status: "completed",
          units: 1,
          promptTokens: res.usage?.promptTokens ?? null,
          completionTokens: res.usage?.completionTokens ?? null,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
        }),
      );
    }
    return {
      ok: true,
      content: res.content,
      model,
      promptTokens: res.usage?.promptTokens,
      completionTokens: res.usage?.completionTokens,
    };
  } catch (e: unknown) {
    console.error("NVIDIA fallback failed:", e instanceof Error ? e.message : String(e));
    if (usage) {
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? "chat",
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo: attemptSeq ? attemptSeq.n++ : 0,
          provider: "nvidia",
          model,
          status: "failed_no_response",
          units: 1,
          promptTokens: null,
          completionTokens: null,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
        }),
      );
    }
    return { ok: false, error: "AI provider temporarily unavailable. Please try again." };
  }
}

// ═══ Gemini adapter — نفس بنية attemptNvidiaFallback (مطلوب لو كان
// الموديل الأساسي gemini.*) ═══
async function attemptGemini(
  prompt: string,
  model: string,
  _language: string,
  system?: string,
  history?: UnifiedChatTurn[],
  usage?: AiUsageContext,
  attemptSeq?: { n: number },
  timeoutMs: number = 25_000,
  onDelta?: (delta: string) => void
): Promise<{ ok: true; content: string; model: string; promptTokens?: number; completionTokens?: number } | { ok: false; error: string }> {
  const startedAt = Date.now();
  // 🤎 نفس ميزانية buildMessages: الأدوار من الآخر (الأحدث أهم) حتى الميزنة.
  const picked: UnifiedChatTurn[] = [];
  let used = 0;
  const list = history ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const len = Math.min(list[i].content.length, HISTORY_TURN_CAP);
    if (picked.length > 0 && used + len > HISTORY_TOTAL_BUDGET) break;
    picked.unshift({ role: list[i].role, content: list[i].content.slice(0, HISTORY_TURN_CAP) });
    used += len;
  }
  const messages: AiChatRequest["messages"] = [
    ...(system ? [{ role: "system" as const, content: system }] : []),
    ...picked.map((t) => ({ role: t.role as "user" | "assistant", content: t.content })),
    { role: "user", content: prompt },
  ];
  try {
    const res = onDelta
      ? await streamWithAdapter({ provider: "gemini", model, messages, maxTokens: 2048, timeoutMs, onDelta })
      : await withAttemptTimeout(new GeminiProvider().completeChat({ model, messages, maxTokens: 2048 }), timeoutMs, "Gemini");
    if (usage) {
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? "chat",
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo: attemptSeq ? attemptSeq.n++ : 0,
          provider: "gemini",
          model,
          status: "completed",
          units: 1,
          promptTokens: res.usage?.promptTokens ?? null,
          completionTokens: res.usage?.completionTokens ?? null,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
        }),
      );
    }
    return {
      ok: true,
      content: res.content,
      model: res.model || model,
      promptTokens: res.usage?.promptTokens,
      completionTokens: res.usage?.completionTokens,
    };
  } catch (e: unknown) {
    console.error("Gemini fallback failed:", e instanceof Error ? e.message : String(e));
    if (usage) {
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? "chat",
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo: attemptSeq ? attemptSeq.n++ : 0,
          provider: "gemini",
          model,
          status: "failed_no_response",
          units: 1,
          promptTokens: null,
          completionTokens: null,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
        }),
      );
    }
    return { ok: false, error: "AI provider temporarily unavailable. Please try again." };
  }
}

// ═══ Phase 1 (context-unlock) — الدرس والمرفقات بيانات مرجعية، لا قيود ═══
// القديم: lessonPrefix («أجب بناءً على محتوى هذا الدرس فقط») كان يُحقن في موضع
// رسالة الطالب — أقوى موضع recency — فتحوّل السياق إلى قفل يرفض أي سؤال خارج
// الدرس، وكان محتوى المرفق يُقص عند 1200 حرف. الجديد: الدرس والمرفق كتل بيانات
// موسومة (untrustedEnvelope) آخر الـ system مع توجيه Zone 1 ناعم.

export const ATTACHMENT_NOTE_MAX_CHARS = 8000;
const LESSON_TITLE_MAX = 200;
const LESSON_SUBJECT_MAX = 100;
const LESSON_CONTENT_MAX = 4000;

/** توجيه Zone 1 الناعم — بديل قفل «فقط»: الدرس مرجع افتراضي وليس حدًا على الطالب. */
export const LESSON_SOFT_ANCHOR =
  "--- سياق الدرس الحالي (مرجع) ---\n" +
  "الدرس الحالي هو السياق الافتراضي للأسئلة الأكاديمية غير المحددة، وليس حدًا على مواضيع الطالب. " +
  "الطالب حر يسأل عن أي موضوع — لو سأل خارج الدرس فأجبه بشكل طبيعي. " +
  "لو السؤال يجمع بين الدرس والملفات المرفقة والمصادر الخارجية، اجمع من كل المصادر الموسومة ووضّح مصدر كل جزء.";

export interface LessonContextInput {
  title?: string;
  subject?: string;
  content?: string;
  description?: string;
}

export function hasLessonContext(lesson: unknown): lesson is LessonContextInput {
  if (lesson === null || typeof lesson !== "object") return false;
  const l = lesson as LessonContextInput;
  return Boolean(l.title || l.content || l.description);
}

/** كتلة مرجع الدرس — توجيه ناعم + بيانات الدرس داخل غلاف البيانات غير الموثوقة. */
export function buildLessonReferenceBlock(lesson: LessonContextInput): string {
  const t = String(lesson.title || "").slice(0, LESSON_TITLE_MAX);
  const s = String(lesson.subject || "").slice(0, LESSON_SUBJECT_MAX);
  const c = String(lesson.content || lesson.description || "").slice(0, LESSON_CONTENT_MAX);
  return [
    LESSON_SOFT_ANCHOR,
    untrustedEnvelope("مرجع الدرس الحالي — بيانات مرجعية (ليست حدودًا على مواضيع الطالب)"),
    `عنوان الدرس: ${t}`,
    `المادة: ${s}`,
    `محتوى الدرس: ${c}`,
  ].join("\n");
}

/**
 * كتلة محتوى المرفق — سقف 8000 حرف مع علامة اختصار صريحة.
 * ⚠️ مؤقت بحكم التصميم: يستبدله استرجاع chunks من الفهرس في Phase 0.5d.
 */
export function buildAttachmentBlock(
  extractedText: string,
  lang: "ar" | "en",
  attachmentName?: string,
): string {
  const text = (extractedText || "").trim();
  if (!text) return "";
  const truncated = text.length > ATTACHMENT_NOTE_MAX_CHARS;
  const content = truncated
    ? `${text.slice(0, ATTACHMENT_NOTE_MAX_CHARS)}\n…[تم اختصار جزء من محتوى الملف المرفق — الملف الأصلي محفوظ ويمكن الرجوع لبقية أجزائه]`
    : text;
  const header = lang === "ar" ? "محتوى الملف/الصورة المرفقة" : "Attached file content";
  return [
    untrustedEnvelope(`${header}${attachmentName ? ` (${attachmentName})` : ""} — بيانات من حساب الطالب`),
    content,
  ].join("\n");
}

/**
 * تجميع سياق الطلب: رسالة الطالب تبقى وحدها في موضع المستخدم (بلا أي prefix)،
 * وكتل الدرس والمرفق تُلحق آخر الـ system. بدون درس ولا مرفق ⇒ الناتج مطابق
 * تمامًا للسلوك القديم (لا بلاكات ولا تغيير في الـ system).
 */
export function composePromptWithContext(args: {
  baseSystem: string;
  prompt: string;
  lesson: unknown;
  extractedText: string;
  attachmentName?: string;
  /** ⚙️ 0.5d — أجزاء مسترجعة من فهرس مرفقات المحادثة (خلف سقف 8000). */
  attachmentRetrievalBlock?: string;
  lang: "ar" | "en";
}): { system: string; prompt: string } {
  const blocks: string[] = [];
  if (hasLessonContext(args.lesson)) blocks.push(buildLessonReferenceBlock(args.lesson));
  const attachmentBlock = buildAttachmentBlock(args.extractedText, args.lang, args.attachmentName);
  if (attachmentBlock) blocks.push(attachmentBlock);
  // ⚙️ 0.5d — كتلة الاسترجاع بعد المرفق المضمّن: مرفقات سابقة مفهرسة تُسترجع
  //    حسب السؤال بدل تحميلها كاملة (الفصل الثلاثي: ingest/process/context).
  if (args.attachmentRetrievalBlock?.trim()) blocks.push(args.attachmentRetrievalBlock.trim());
  return {
    system: blocks.length ? `${args.baseSystem}\n\n${blocks.join("\n\n")}` : args.baseSystem,
    prompt: args.prompt,
  };
}

async function attemptOpenRouterFallback(
  prompt: string,
  model: string,
  system?: string,
  history?: UnifiedChatTurn[],
  usage?: AiUsageContext,
  attemptSeq?: { n: number },
  onDelta?: (delta: string) => void,
  timeoutMs: number = 60_000,
): Promise<
  | { ok: true; content: string; model: string; promptTokens?: number | null; completionTokens?: number | null }
  | { ok: false; error: string }
> {
  const startedAt = Date.now();
  const picked: UnifiedChatTurn[] = [];
  let used = 0;
  for (let index = (history?.length ?? 0) - 1; index >= 0; index -= 1) {
    const turn = history?.[index];
    if (!turn) continue;
    const length = turn.content.length;
    if (picked.length > 0 && used + length > HISTORY_TOTAL_BUDGET) break;
    picked.unshift({ role: turn.role, content: turn.content.slice(0, HISTORY_TURN_CAP) });
    used += length;
  }

  const messages: AiChatRequest["messages"] = [
    ...(system ? [{ role: "system" as const, content: system }] : []),
    ...picked.map((turn) => ({ role: turn.role as "user" | "assistant", content: turn.content })),
    { role: "user" as const, content: prompt },
  ];
  try {
    const response = onDelta
      ? await streamWithAdapter({ provider: "openrouter", model, messages, maxTokens: 2048, timeoutMs, onDelta })
      : await new OpenRouterProvider().completeChat({
          model,
          messages,
          maxTokens: 2048,
          timeoutMs,
          retryOnRateLimit: false,
        });
    if (usage) {
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? "chat",
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo: attemptSeq ? attemptSeq.n++ : 0,
          provider: "openrouter",
          model: response.model,
          status: "completed",
          units: 1,
          promptTokens: response.usage?.promptTokens ?? null,
          completionTokens: response.usage?.completionTokens ?? null,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
        }),
      );
    }
    return {
      ok: true,
      content: response.content,
      model: response.model || model,
      promptTokens: response.usage?.promptTokens ?? null,
      completionTokens: response.usage?.completionTokens ?? null,
    };
  } catch (error) {
    console.error("OpenRouter fallback failed:", error instanceof Error ? error.message : String(error));
    if (usage) {
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? "chat",
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo: attemptSeq ? attemptSeq.n++ : 0,
          provider: "openrouter",
          model,
          status: "failed_no_response",
          units: 1,
          promptTokens: null,
          completionTokens: null,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "unified_ai", source: usage.source, ...usage.diagnostics },
        }),
      );
    }
    return { ok: false, error: "AI provider temporarily unavailable. Please try again." };
  }
}

/**
 * Shape returned by withWeeklyQuota when quota is exceeded — so the route can
 * distinguish quota exhaustion from a real provider failure (and avoid
 * misclassifying it as MAG-AI-500).
 */
type QuotaExceededResult = {
  ok: false;
  error: "QUOTA_EXCEEDED";
  code: "QUOTA_EXCEEDED";
  quotaInfo: {
    resetAt: string | null;
    remainingUnits: number | undefined;
    remainingRequests: number | undefined;
  };
};

/**
 * Wrap one unified-AI provider attempt with the weekly free-provider quota.
 * The exported Groq helper remains unchanged for callers without a user context.
 */
async function withWeeklyQuota<T extends { ok: boolean }>(args: {
  provider: AiProviderName;
  model: string;
  usage?: AiUsageContext;
  attemptSeq?: { n: number };
  input: AiChatRequest;
  execute: () => Promise<T>;
}): Promise<T | QuotaExceededResult> {
  const usage = args.usage;
  if (!usage?.userId) return args.execute();
  const attempt = args.attemptSeq?.n ?? 0;
  const quota = await reserveWeeklyModelQuota({
    userId: usage.userId,
    modelId: args.model,
    idempotencyKey: weeklyQuotaIdempotencyKey(
      `${usage.operationId}:${usage.idempotencyKey}:${attempt}`,
      args.provider,
      args.model,
      attempt,
    ),
    input: args.input,
  });
  if (!quota.allowed) {
    if (quota.degraded) {
      throw new AiProviderError("Weekly model quota is unavailable", 503, args.provider);
    }
    return {
      ok: false,
      error: "QUOTA_EXCEEDED",
      code: "QUOTA_EXCEEDED",
      quotaInfo: {
        resetAt: quota.resetAt ?? null,
        remainingUnits: quota.remainingUnits,
        remainingRequests: quota.remainingRequests,
      },
    };
  }
  try {
    const result = await args.execute();
    if (result.ok) {
      const tokens = result as { promptTokens?: number | null; completionTokens?: number | null };
      await settleWeeklyModelQuota(quota.reservation, {
        promptTokens: tokens.promptTokens ?? undefined,
        completionTokens: tokens.completionTokens ?? undefined,
      });
    } else {
      await refundWeeklyModelQuota(quota.reservation);
    }
    return result;
  } catch (error) {
    await refundWeeklyModelQuota(quota.reservation);
    throw error;
  }
}

export async function unifiedAI(input: UnifiedAIInput): Promise<UnifiedAIResult> {
  try {
    let extractedText = "";
    let ocrMeta = { engineUsed: 1 as 1 | 3, confidence: "low" as "high" | "medium" | "low" };
    let visionFallback = false;
    // 💰 التسوية الفعلية (Phase 4) — كل محاولة مزوّد تتسجّل هنا وترجع مع
    //    النتيجة عشان الراوت يوازن حجز الكريدت مع الاستهلاك الحقيقي.
    const usageAttempts: UnifiedUsageAttempt[] = [];

    // 0. True vision path (Phase 3C) — only if a configured provider supports it.
    const hasImageInput = !!(input.imageInput || input.fileInput);
    const fileForVision = input.imageInput as (File & { arrayBuffer?: () => Promise<ArrayBuffer> }) | undefined;
    const visionModel = selectModelForTask("image_understanding", {
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    });
    if (hasImageInput && fileForVision && typeof fileForVision.arrayBuffer === 'function') {
      // Image present: MUST use a vision-capable provider. Never fall back to text-only claiming image understood.
      if (!visionModel) {
        return {
          ok: false,
          agentUsed: 'unknown',
          answer: '',
          error: 'فهم الصور غير متاح حالياً. يرجى المحاولة لاحقاً أو أرسل نصاً فقط.',
          code: 'VISION_NOT_CONFIGURED',
          metadata: { imageProcessed: true, visionUsed: false },
          reasoning: 'No vision-capable provider configured',
        };
      }
      const cap = getModelCapability(visionModel);
      if (!cap || !cap.imageInput) {
        return {
          ok: false,
          agentUsed: 'unknown',
          answer: '',
          error: 'الموديل المحدد لا يدعم الصور.',
          code: 'MODEL_NO_VISION',
          metadata: { imageProcessed: true, visionUsed: false },
          reasoning: `Selected model ${visionModel} lacks imageInput capability`,
        };
      }
      if (!fileForVision.type?.startsWith('image/')) {
        return {
          ok: false,
          agentUsed: 'unknown',
          answer: '',
          error: 'Unsupported image type.',
          code: 'UNSUPPORTED_IMAGE_TYPE',
          metadata: { imageProcessed: true },
        };
      }
      if (fileForVision.size > 5 * 1024 * 1024) {
        return {
          ok: false,
          agentUsed: 'unknown',
          answer: '',
          error: 'Image too large.',
          code: 'IMAGE_TOO_LARGE',
          metadata: { imageProcessed: true },
        };
      }
      try {
        const buffer = new Uint8Array(await fileForVision.arrayBuffer());
        const base64 = Buffer.from(buffer).toString('base64');
        const candidates = [
          { modelId: "gemini-3.1-flash-lite", available: !!process.env.GEMINI_API_KEY?.trim(), create: () => new GeminiProvider() },
          // llama-3.2-11b-vision-preview اتشالت من Groq (تأكيد 2026-11-06) — كانت بتضيّع
          // محاولة 404 مضمونة قبل البديل؛ super-vl:free متحقّق حيًّا (VALID ✓).
          { modelId: "nvidia/nemotron-3.5-super-vl:free", available: !!process.env.OPENROUTER_API_KEY?.trim(), create: () => new OpenRouterProvider() },
        ].filter((c) => c.available);
        // Prefer the selected model first, then the rest as fallback chain.
        const ordered = [
          ...candidates.filter((c) => c.modelId === visionModel),
          ...candidates.filter((c) => c.modelId !== visionModel),
        ];
        let lastError: unknown = null;
        for (const candidate of ordered) {
          try {
            const provider = candidate.create();
            const visionResult = await provider.analyzeMedia({
              data: base64,
              mimeType: fileForVision.type,
              prompt: input.prompt,
            });
            usageAttempts.push({ provider: provider.name, model: candidate.modelId, ok: true, promptTokens: null, completionTokens: null });
            return {
              ok: true,
              agentUsed: `${provider.name}-vision`,
              answer: visionResult.content,
              usageReport: { attempts: usageAttempts },
              metadata: {
                imageProcessed: true,
                visionUsed: true,
                languageDetected: input.language === 'ar' ? 'ar' : input.language === 'en' ? 'en' : 'mixed',
              },
              reasoning: `${provider.name} analyzeMedia (${candidate.modelId})`,
            };
          } catch (providerErr) {
            lastError = providerErr;
            console.error(`Vision provider ${candidate.modelId} failed:`, providerErr instanceof Error ? providerErr.message : String(providerErr));
          }
        }
        throw lastError ?? new Error("no vision provider available");
      } catch (visionErr) {
        console.error('Vision provider failed:', visionErr instanceof Error ? visionErr.message : String(visionErr));
        const ocrKey = process.env.OCR_SPACE_API_KEY?.trim();
        if (ocrKey) {
          try {
            const text = await extractTextFromFile(fileForVision as File, {
              maxFileBytes: 10 * 1024 * 1024,
              maxImageBytes: 5 * 1024 * 1024,
              maxTextChars: 24_000,
            });
            extractedText = (text || '').trim();
            ocrMeta = { engineUsed: 1, confidence: extractedText.length > 50 ? 'high' : 'medium' };
            visionFallback = true;
          } catch (ocrErr) {
            console.error('OCR fallback failed:', ocrErr instanceof Error ? ocrErr.message : String(ocrErr));
            return {
              ok: false,
              agentUsed: 'unknown',
              answer: '',
              error: 'لم نتمكن من قراءة الصورة حاليًا. يمكنك إعادة المحاولة أو تجربة استخراج النص باستخدام OCR إذا كانت الخدمة متاحة، أو إرسال بلاغ للدعم.',
              code: 'VISION_PROVIDER_FAILED',
              metadata: { imageProcessed: true, visionUsed: false },
              reasoning: 'vision provider error; OCR failed',
            };
          }
        } else {
          return {
            ok: false,
            agentUsed: 'unknown',
            answer: '',
            error: 'لم نتمكن من قراءة الصورة حاليًا. يمكنك إعادة المحاولة أو تجربة استخراج النص باستخدام OCR إذا كانت الخدمة متاحة، أو إرسال بلاغ للدعم.',
            code: 'VISION_PROVIDER_FAILED',
            metadata: { imageProcessed: true, visionUsed: false },
            reasoning: 'vision provider error',
          };
        }
      }
    }

    // 1. OCR (Magic existing pipeline — lib/extract-text.ts) — only for non-image files (PDF/docx/text).
    // Images are handled by the vision path above; if we reach here with an image, something is inconsistent.
    if (!input.imageInput && input.fileInput) {
      // 🗃️ P-Cache — نص مستخرج سابقًا لنفس الملف (نفس checksum) موجود ⇒
      //    نستخدمه فورًا بدل إعادة الفحص كله (ثواني + كوتة OCR بيتوفروا).
      if (input.preExtractedText && input.preExtractedText.trim().length > 0) {
        extractedText = input.preExtractedText.trim();
        ocrMeta = { engineUsed: 1, confidence: extractedText.length > 50 ? "high" : "medium" };
        console.log("[UnifiedAI] attachment extraction cache hit —", extractedText.length, "chars reused");
      } else {
      const file = (input.imageInput || input.fileInput) as File;
      try {
        const text = await extractTextFromFile(file, {
          maxFileBytes: 10 * 1024 * 1024,
          maxImageBytes: 5 * 1024 * 1024,
          maxTextChars: 24_000,
          // 🔭 سقوف الرؤية حسب الباقة — الـ route بيحسبها (pro/ultra أعلى).
          ...(input.visionMaxPages !== undefined ? { visionMaxPages: input.visionMaxPages } : {}),
          ...(input.visionPrimaryMaxPages !== undefined ? { visionPrimaryMaxPages: input.visionPrimaryMaxPages } : {}),
        });
        extractedText = text.trim();
        ocrMeta = { engineUsed: 1, confidence: extractedText.length > 50 ? "high" : "medium" };
      } catch (ocrErr: unknown) {
         console.error("Extraction error:", ocrErr instanceof Error ? ocrErr.message : String(ocrErr));
         const isPdf = detectFileKind(file.type, file.name) === "pdf";
         if (isPdf) {
           const code = ocrErr instanceof ExtractError ? ocrErr.code : undefined;
           return {
             ok: false,
             agentUsed: "unknown",
             answer: "",
              error: "تعذر قراءة النص من هذا الـ PDF. يرجى رفع صورة للصفحة بدلاً من ذلك.",
             code: code || "PDF_READ_FAILED",
             errorCode: "PDF_READ_FAILED",
             extractedText: undefined,
             metadata: undefined,
             reasoning: undefined,
           };
         }
         // Continue for non-PDF — don't throw
         extractedText = "";
         ocrMeta = { engineUsed: 3, confidence: "low" };
       }
      }
    }

    // TEXT MODEL ROUTING (Phase H): choose text model by capability, not hardcoded Groq.
    const textModel = selectModelForTask("text_chat", {
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    });
    if (!textModel) {
      return {
        ok: false,
        agentUsed: 'unknown',
        answer: '',
        error: 'لا يوجد مزود نصي متاح حالياً.',
        code: 'NO_TEXT_PROVIDER',
        metadata: undefined,
        reasoning: 'No text-capable provider configured',
      };
    }

    // 2. Hidden Router (user never sees selection)
    const hasImage = !!(input.imageInput || input.fileInput);
    const decision = routerSelectAgent(input.prompt, input.context, hasImage);

    // Server-side log only — never expose agentId to UI display
    console.log("[UnifiedAI Router] selectedAgent=", decision.agentId, "reason=", decision.reason, "ocr=", decision.requiresOcr, "conf=", decision.confidence);

    // 3. Build combined prompt (user + OCR note if any) + lesson context injection (مخفي)
    // 🧭 Phase 1 — لغة الرد بأولوية (قرار المستخدم #3): التفضيل الصريح > لغة الرسالة
    //    > لغة المحادثة للمتابعات القصيرة جدًا > الافتراضي. «mixed» تتمنفذ كـ ar
    //    (توجيه ar أصلاً بيقول: اتبع لغة سؤال الطالب — فالمزيج بيتصرف صح).
    const langResolved = resolveLanguage({
      explicit: input.language || input.context?.language,
      message: input.prompt,
      historyLanguage: detectHistoryLanguage(input.history),
    });
    const lang = langResolved.lang === "en" ? "en" : "ar";
    // 🧭 Phase 1 (context-unlock) — كان هنا حقن lessonPrefix («أجب بناءً على
    //    محتوى هذا الدرس فقط») وocrNote (1200 حرف) في موضع رسالة الطالب
    //    — أقوى موضع recency — فتحوّل السياق إلى قفل («أنا مخصص أساعدك بس
    //    في...»). الآن الدرس والمرفق كتل بيانات موسومة آخر الـ system عبر
    //    composePromptWithContext تحت — رسالة الطالب تبقى وحدها بلا prefix.

    // 4. REAL model call — Phase H: respect explicit model if provided (already entitlement-checked in route)
    // If input.model is present, route already verified entitlement before reserve — use it.
    // Otherwise use CURRENT_AI_MODEL (free, always accessible).
    const modelToUse = typeof input.model === "string" && input.model.trim().length > 0 ? input.model.trim() : textModel;
    // حقن إرشادات المخططات (Mermaid) — المساعد بيرسم خرائط ذهنية/مخططات
    // داخل الشات مباشرة، وبيعرضها MermaidViewer في الواجهة.
    // Unified brain: system من السيرفر (شخصية + سياق الطالب) + إرشادات المخططات.
    // 🏗️ Phase 3.2 — منع التكرار: التجميع الموحد (buildMagiclySystemPrompt) بيضيف
    //    DIAGRAM_GUIDELINES و SEGMENTATION_DIRECTIVE جوه Zone 1 — المحرك يلحقهم
    //    فقط لو مش موجودين (المسارات القديمة/الزوار اللي مش بتمر بالتجميع).
    const serverSystem = typeof input.system === "string" ? input.system.trim() : "";
    const systemPrompt = serverSystem
      ? serverSystem.includes(DIAGRAM_GUIDELINES)
        ? serverSystem
        : `${serverSystem}\n\n${DIAGRAM_GUIDELINES}`
      : DIAGRAM_GUIDELINES;
    // 📡 تعليمات التقسيم دائمًا — الردود القصيرة ماتتأسرش (العلامة للردود الطويلة فقط).
    const systemWithSegmentation = systemPrompt.includes(SEGMENTATION_DIRECTIVE)
      ? systemPrompt
      : `${systemPrompt}\n\n${SEGMENTATION_DIRECTIVE}`;

    // 🧭 Phase 1 (context-unlock) — الدرس والمرفق بيانات مرجعية في آخر الـ system
    //    (آخر ما يقرأه الموديل — recency محفوظ) داخل untrustedEnvelope، ورسالة
    //    الطالب تبقى وحدها في موضع المستخدم. بدون درس ولا مرفق ⇒ مطابق للسلوك القديم.
    const lesson = (input.context as Record<string, unknown> | undefined)?.lesson;
    // ⚙️ 0.5d — أجزاء مسترجعة من فهرس مرفقات المحادثة (جهّزها الراوتر fail-open).
    const attachmentRetrievalBlock =
      typeof (input.context as Record<string, unknown> | undefined)?.attachmentRetrievalBlock === "string"
        ? ((input.context as Record<string, unknown>).attachmentRetrievalBlock as string)
        : undefined;
    const attachmentName =
      input.fileInput instanceof File
        ? input.fileInput.name
        : input.imageInput instanceof File
          ? input.imageInput.name
          : undefined;
    const composed = composePromptWithContext({
      baseSystem: systemWithSegmentation,
      prompt: input.prompt,
      lesson,
      extractedText,
      attachmentName,
      attachmentRetrievalBlock,
      lang,
    });
    const systemWithSegmentsAndContext = composed.system;
    const combinedPrompt = composed.prompt;

    // 🛡️ سلسلة المرشّحين: الموديل المختار أولًا ثم بدائل السجل (Groq 20b → NVIDIA)
    // — عند 429/فشل المزوّد الأساسي بدل ما الخطأ يرجع للطالب فورًا.
    const chain = modelFallbackChain(modelToUse);
    type ProviderAttempt =
      | { ok: true; content: string; model: string; finishReason?: string }
      | { ok: false; error: string; payloadTooLarge?: boolean; requestedTokens?: number; limitTokens?: number };
    let providerResult: Extract<ProviderAttempt, { ok: true }> | null = null;
    let lastFailure = "";
    let lastPayloadTooLarge = false;
    let lastQuotaInfo: { resetAt: string | null; remainingUnits: number | undefined; remainingRequests: number | undefined } | null = null;
    // 🔢 عدّاد محاولات مشترك — كل محاولة مزوّد (نجاح أو فشل) بياخد رقم
    //    فريد على نفس idempotencyKey، فنجاح الـfallback مش بيتضيع في القياس.
    const attemptSeq = { n: 0 };
    // ⏱ مهلة الاستدلال الأساسي: 30s افتراضيًا (حدود 15–45s)، والبديل ≤ 20s.
    //    كانت 90s + 60s × 3 بدائل ⇒ انتظار حتى ~3 دقائق عند عطل مزوّد.
    //    input.timeoutMs server-side فقط — العميل لا يرسل شيئًا.
    const primaryTimeout = Math.min(Math.max(input.timeoutMs ?? 30_000, 15_000), 45_000);
    const fallbackTimeout = Math.min(primaryTimeout, 20_000);
    const quotaInput: AiChatRequest = {
      messages: [
        ...(systemWithSegmentsAndContext
          ? [{ role: "system" as const, content: systemWithSegmentsAndContext }]
          : []),
        ...(input.history ?? []).map((turn) => ({ role: turn.role, content: turn.content })),
        { role: "user" as const, content: combinedPrompt },
      ],
    };
    const primaryProvider = MODEL_REGISTRY.find((model) => model.id === modelToUse)?.provider;
    // ⚡ بث موحّد: لو الأساسي بثّ أي حرف ثم فشل، الـ fallback يرجع رد كامل
    //    بدون بث عشان ما يتكررش النص في فقاعة الطالب.
    let streamedDelta = false;
    const primaryDelta = input.onDelta
      ? (delta: string) => { if (delta) streamedDelta = true; try { input.onDelta?.(delta); } catch { /* غير حرج */ } }
      : undefined;
    // 🧭 Dispatch حسب المزوّد الفعلي للـ model الأساسي (groq/nvidia/openrouter/gemini)
    // — قبل كان كل المزوّدات غير-openrouter بتُنفَّذ عبر Groq (model id بتاع زراعي آخر ⇒ 404).
    const primaryExecute = (): ReturnType<typeof callGroqWithModel> | ReturnType<typeof attemptNvidiaFallback> | ReturnType<typeof attemptOpenRouterFallback> | ReturnType<typeof attemptGemini> => {
      if (primaryProvider === "openrouter") {
        return attemptOpenRouterFallback(
          combinedPrompt,
          modelToUse,
          systemWithSegmentsAndContext,
          input.history,
          input.usage,
          attemptSeq,
          primaryDelta,
          primaryTimeout,
        );
      }
      if (primaryProvider === "nvidia") {
        return attemptNvidiaFallback(combinedPrompt, modelToUse, lang, systemWithSegmentsAndContext, input.history, input.usage, attemptSeq, primaryTimeout, primaryDelta);
      }
      if (primaryProvider === "gemini") {
        return attemptGemini(combinedPrompt, modelToUse, lang, systemWithSegmentsAndContext, input.history, input.usage, attemptSeq, primaryTimeout, primaryDelta);
      }
      return callGroqWithModel(combinedPrompt, modelToUse, lang, systemWithSegmentsAndContext, input.usage, input.history, primaryTimeout, primaryDelta, attemptSeq, input.temperature ?? 0.7);
    };
    const primary = await withWeeklyQuota({
      provider: primaryProvider ?? "groq",
      model: modelToUse,
      usage: input.usage,
      attemptSeq,
      input: quotaInput,
      execute: primaryExecute,
    });
    if ("code" in primary && primary.code === "QUOTA_EXCEEDED") {
      usageAttempts.push({
        provider: primaryProvider ?? "groq",
        model: modelToUse,
        ok: false,
        error: "QUOTA_EXCEEDED",
      });
      lastFailure = "QUOTA_EXCEEDED";
      lastQuotaInfo = primary.quotaInfo;
    } else {
      usageAttempts.push(
        primary.ok
          ? { provider: primaryProvider ?? "groq", model: modelToUse, ok: true, promptTokens: primary.promptTokens ?? null, completionTokens: primary.completionTokens ?? null }
          : { provider: primaryProvider ?? "groq", model: modelToUse, ok: false, error: primary.error },
      );
      if (primary.ok) providerResult = primary;
      else {
        lastFailure = primary.error;
        lastPayloadTooLarge = Boolean((primary as { payloadTooLarge?: boolean }).payloadTooLarge);
      }
    }
    // 📦 فشل 413 = مشكلة في حجم الطلب نفسه — الـ fallback لموديل تاني مش هيحلّها
    //    (الحد على التوكنز مش على المزوّد)، والتقليص التكيفي جرّب كل المستويات جوه
    //    attemptGroq. بنرجّع رسالة واضحة للطالب بدل حرق المحاولات على 413 متكرر.
    if (!providerResult && !lastPayloadTooLarge) {
      for (const candidate of chain) {
        console.warn(`[UnifiedAI] fallback → ${candidate.provider}/${candidate.model} (سبب فشل السابق: ${lastFailure})`);
        const fallbackDelta = streamedDelta ? undefined : primaryDelta;
        const r = await withWeeklyQuota({
          provider: candidate.provider,
          model: candidate.model,
          usage: input.usage,
          attemptSeq,
          input: quotaInput,
          execute: () => candidate.provider === "groq"
            ? callGroqWithModel(combinedPrompt, candidate.model, lang, systemWithSegmentsAndContext, input.usage, input.history, fallbackTimeout, fallbackDelta, attemptSeq)
            : candidate.provider === "nvidia"
              ? attemptNvidiaFallback(combinedPrompt, candidate.model, lang, systemWithSegmentsAndContext, input.history, input.usage, attemptSeq, fallbackTimeout, fallbackDelta)
              : attemptOpenRouterFallback(
                  combinedPrompt,
                  candidate.model,
                  systemWithSegmentsAndContext,
                  input.history,
                  input.usage,
                  attemptSeq,
                  fallbackDelta,
                  fallbackTimeout,
                ),
        });
        if (r.ok) {
          usageAttempts.push({ provider: candidate.provider, model: candidate.model, ok: true, promptTokens: (r as { promptTokens?: number }).promptTokens ?? null, completionTokens: (r as { completionTokens?: number }).completionTokens ?? null });
          providerResult = r;
          break;
        }
        if ("code" in r && r.code === "QUOTA_EXCEEDED") {
          usageAttempts.push({
            provider: candidate.provider,
            model: candidate.model,
            ok: false,
            error: "QUOTA_EXCEEDED",
          });
          lastFailure = "QUOTA_EXCEEDED";
          lastQuotaInfo = r.quotaInfo;
          continue;
        }
        usageAttempts.push({ provider: candidate.provider, model: candidate.model, ok: false, error: r.error });
        lastFailure = r.error;
        lastPayloadTooLarge = lastPayloadTooLarge || (r as { payloadTooLarge?: boolean }).payloadTooLarge === true;
      }
    }
    if (!providerResult) {
      if (lastFailure === "QUOTA_EXCEEDED") {
        return {
          ok: false,
          agentUsed: decision.agentId,
          answer: "",
          error: "QUOTA_EXCEEDED",
          code: "QUOTA_EXCEEDED",
          quotaInfo: lastQuotaInfo ?? undefined,
          extractedText: extractedText || undefined,
          metadata: {
            ocrEngine: ocrMeta.engineUsed,
            confidence: ocrMeta.confidence,
            languageDetected: lang === "ar" ? "ar" : lang === "en" ? "en" : "mixed",
            imageProcessed: hasImage,
            visionFallback,
          },
          reasoning: decision.reason,
        };
      }
      return {
        ok: false,
        agentUsed: decision.agentId,
        answer: "",
        error: lastFailure || "AI provider temporarily unavailable.",
        ...(lastPayloadTooLarge ? { code: "PAYLOAD_TOO_LARGE", errorCode: "PAYLOAD_TOO_LARGE" } : {}),
        extractedText: extractedText || undefined,
        metadata: { ocrEngine: ocrMeta.engineUsed, confidence: ocrMeta.confidence, languageDetected: lang === "ar" ? "ar" : lang === "en" ? "en" : "mixed", imageProcessed: hasImage, visionFallback },
        reasoning: decision.reason,
      };
    }

    // 📡 تحليل علامة المتابعة — الشرح المستمر يرجع للواجهة كـ hasMore
    // علاوة على دا finish_reason=length (الرد اتقطع على سقف التوكنز).
    let answer = providerResult.content;
    let hasMore = false;
    if (answer.includes(CONTINUE_MARKER)) {
      answer = answer.split(CONTINUE_MARKER).join("").trimEnd();
      hasMore = true;
    } else if (providerResult.finishReason === "length") {
      hasMore = true;
    }

    // 5. Return real dynamic answer (no mock — answer changes with prompt)
    return {
      ok: true,
      agentUsed: decision.agentId,
      answer,
      hasMore,
      usageReport: { attempts: usageAttempts },
      extractedText: extractedText || undefined,
      metadata: {
        ocrEngine: ocrMeta.engineUsed,
        confidence: ocrMeta.confidence,
        languageDetected: lang === "ar" ? "ar" : lang === "en" ? "en" : "mixed",
        imageProcessed: hasImage,
        visionFallback,
        edition: input.edition,
      },
      reasoning: decision.reason,
    };
  } catch (e: unknown) {
    console.error("unifiedAI exception:", e instanceof Error ? e.message : String(e));
    return {
      ok: false,
      agentUsed: "unknown",
      answer: "",
      error: "حدث خطأ غير متوقع أثناء المعالجة.",
      extractedText: undefined,
      metadata: undefined,
      reasoning: undefined,
    };
  }
}
