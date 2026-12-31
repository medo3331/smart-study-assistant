import type {
  AiChatMessage,
  AiChatPayload,
  AiChatRequest,
  AiChatResponse,
  AiMediaAnalysisRequest,
  AiMediaGenerationRequest,
  AiMediaProvider,
  AiMediaResult,
  AiTextProvider,
} from "./types";
import { AiProviderError } from "./types";
import { withRetry, isRetryableProviderStatus } from "./provider-retry";
import {
  isOpenRouterModelQuotaBlocked,
  markOpenRouterModelRateLimited,
  recordOpenRouterQuotaResponse,
} from "./openrouter-quota";

/**
 * OpenRouter عبر واجهته المتوافقة مع OpenAI — مزوّد اختياري بالكامل.
 * غياب OPENROUTER_API_KEY = NOT_CONFIGURED والتطبيق شغّال عادي.
 *
 * القواعد:
 * - نفس نظام الأخطاء الحالي (AiProviderError) — ممنوع تصنيف موازي.
 * - استجابة 200 من غير محتوى = EMPTY_RESPONSE (فشل كامل).
 * - الرؤية (فهم الصور) بتتحدد من input_modalities للسجل، مش من اسم الموديل.
 * - توليد الصور بيمشي بس عبر موديلات image_generation المسجّلة والمتحقق
 *   منها كمجانية — مفيش موديل مجاني مؤكد دلوقتي فالقدرة دي شكلية هنا،
 *   والراوتر هو اللي بيقرر قبل الاستدعاء.
 */

const OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_OPENROUTER_MODEL = "nvidia/nemotron-3.5-lightning:free";

/** مهلة كل طلب OpenRouter — بعدها TIMEOUT فيسمح بالـ fallback. */
export const OPENROUTER_TIMEOUT_MS = 30_000;

function isPayload(value: unknown): value is AiChatPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * خطأ المزوّد جوه الرد (200) — OpenRouter ساعات بيرجّع `error` جسمه
 * (كوتة/موديل مش متاح/بلوك) من غير status code مناسب.
 *
 * ⚠️ **ليه مهم**: الرد ده كان بيتقرا «رد فاضي» ⇒ خطأ 200 ⇒ الراوتر كان
 *    بيقف عنده. دلوقتي بيبقى خطأ **مؤقت** (429/502) ⇒ الراوتر بينتقل
 *    للمزوّد اللي بعده زي ما المفروض.
 */
export type OpenRouterErrorShape = {
  code?: unknown;
  message?: unknown;
  metadata?: { raw?: unknown };
};

/** يستخرج تفاصيل الـerror من جسم الرد (لو موجودة). */
function readOpenRouterError(payload: unknown): { message: string; status: number } {
  const error = (payload as { error?: OpenRouterErrorShape } | null)?.error;
  if (!error || typeof error !== "object") {
    return { message: "OpenRouter returned an invalid response", status: 502 };
  }
  const rawMessage =
    typeof error.message === "string"
      ? error.message
      : typeof (error.metadata as { raw?: unknown } | undefined)?.raw === "string"
        ? String((error.metadata as { raw: string }).raw)
        : "OpenRouter returned an error payload";
  const code = typeof error.code === "number" ? error.code : undefined;

  // ⚠️ ترتيب التصنيف: الكوتة (429) قبل auth (401/403) قبل الباقي.
  if (code === 429 || /rate limit|too many requests|credit|quota/i.test(rawMessage)) {
    return { message: rawMessage, status: 429 };
  }
  if (code === 401 || code === 403) {
    return { message: rawMessage, status: 401 };
  }
  if (code === 404) {
    return { message: rawMessage, status: 404 };
  }
  return { message: rawMessage, status: 502 };
}

/**
 * يتحقق من جسم الرد: لازم يكون فيه `choices` **و** مافيش `error`.
 *
 * ⚠️ **السلوك**: أي مخالفة ⇒ `AiProviderError` بحالة مؤقتة (502/429) ⇒
 *    الراوتر بيكمّل على المزوّد اللي بعده (fallback) بدل ما الطلب كله
 *    يفشل بـ503 «كل المزوّدات فشلوا».
 */
export function validateOpenRouterPayload(payload: unknown): AiChatPayload {
  if (!isPayload(payload)) {
    throw new AiProviderError("OpenRouter returned an invalid response", 502, "openrouter", "NETWORK");
  }

  const errorPayload = (payload as { error?: unknown }).error;
  if (errorPayload) {
    const { message, status } = readOpenRouterError(payload);
    console.error("ai/openrouter: error payload", status, message.slice(0, 500));
    throw new AiProviderError(
      `OpenRouter returned an error payload: ${message}`,
      status,
      "openrouter",
      status === 429 ? "RATE_LIMIT" : "HTTP_STATUS"
    );
  }

  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    console.error("ai/openrouter: response has no choices");
    throw new AiProviderError("OpenRouter response has no choices", 502, "openrouter", "EMPTY_RESPONSE");
  }

  return payload;
}

/** مفتاح OpenRouter من البيئة — بدون قيمة افتراضية أو طباعة. */
export function openrouterApiKey(): string | undefined {
  return process.env.OPENROUTER_API_KEY?.trim() || undefined;
}

/** يبني رسالة متوافقة مع OpenAI مع دعم الرؤية عند توفر صورة إدخال. */
export function buildVisionMessage(
  message: AiChatMessage,
  imageData: string,
  mimeType: string
) {
  const text =
    typeof message.content === "string"
      ? message.content
      : message.content
          .filter((part): part is { type: "text"; text: string } => part.type === "text")
          .map((part) => part.text)
          .join(" ");
  return {
    role: "user" as const,
    content: [
      { type: "text", text },
      {
        type: "image_url",
        image_url: { url: imageData.startsWith("data:") ? imageData : `data:${mimeType};base64,${imageData}` },
      },
    ],
  };
}

export class OpenRouterProvider implements AiTextProvider, AiMediaProvider {
  readonly name = "openrouter" as const;

  async completeChat(input: AiChatRequest & { imageDataUrl?: string }): Promise<AiChatResponse> {
    const retryOnRateLimit = input.retryOnRateLimit !== false;
    const apiKey = openrouterApiKey();
    if (!apiKey) {
      console.error("ai/openrouter: OPENROUTER_API_KEY غير معرف");
      throw new AiProviderError("OpenRouter is not configured", 503, this.name);
    }
    const model = input.model ?? DEFAULT_OPENROUTER_MODEL;
    if (isOpenRouterModelQuotaBlocked(model)) {
      throw new AiProviderError("OpenRouter model quota cooldown", 429, this.name, "RATE_LIMIT");
    }

    // 🔁 إعادة المحاولة: 429/5xx مؤقتة ⇒ نعيد المحاولة بتباعد أسي
    //    (1s ⇒ 2s) قبل ما نرمي. من غيرها كان أي تعطّل لحظي بيخسر
    //    الطلب كله وبيطلع «كل المزوّدات فشلوا».
    return withRetry(
      async (attempt) => this.completeChatOnce(input, apiKey, attempt, model),
      {
        isRetryable: (error) => {
          const status = (error as { status?: unknown } | null)?.status;
          if (isOpenRouterModelQuotaBlocked(model)) return false;
          if (!retryOnRateLimit && status === 429) return false;
          return typeof status === "number" && isRetryableProviderStatus(status);
        },
        onRetry: ({ attempt: nextAttempt, delayMs, error }) => {
          console.warn("[ai/openrouter] retrying after transient failure", {
            attempt: nextAttempt,
            delayMs,
            status: (error as { status?: number }).status,
          });
        },
      }
    );
  }

  /** محاولة واحدة لـOpenRouter (من غير إعادة محاولة — دي بتاخد careOfها). */
  private async completeChatOnce(
    input: AiChatRequest & { imageDataUrl?: string },
    apiKey: string,
    attempt = 1,
    model = input.model ?? DEFAULT_OPENROUTER_MODEL
  ): Promise<AiChatResponse> {
    void attempt;

    // الرؤية: لو فيه صورة مبعوتة، آخر رسالة user تتحول لمحتوى multimodal.
    let messages: unknown[] = input.messages;
    const imageDataUrl = (input as { imageDataUrl?: string }).imageDataUrl;
    if (imageDataUrl) {
      const lastUserIndex = [...input.messages].reverse().findIndex((message) => message.role === "user");
      if (lastUserIndex !== -1) {
        const index = input.messages.length - 1 - lastUserIndex;
        const original = input.messages[index];
        messages = [
          ...input.messages.slice(0, index),
          buildVisionMessage(original, imageDataUrl.split(",")[1] ?? "", "image/jpeg"),
          ...input.messages.slice(index + 1),
        ];
        void mimeTypeOf(imageDataUrl);
      }
    }

    let response: Response;
    try {
      response = await fetch(OPENROUTER_CHAT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          // رؤوس تعريف التطبيق — معلومات عامة، مش أسرار.
          "HTTP-Referer": process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000",
          "X-Title": "Magicly AI Core",
        },
        body: JSON.stringify({
          // الموديل بيتحدد من الراوتر من السجل المركزي؛ default احتياط فقط.
          model,
          messages,
          temperature: input.temperature ?? 0.7,
          // ⚠️ السقف اختياري — من غيره موديلات الاستدلال بتصرف كل
          //    الميزانية على التفكير وتطلع `content` فاضية.
          ...(input.maxTokens !== undefined ? { max_tokens: input.maxTokens } : {}),
        }),
        signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        console.error("ai/openrouter: request timed out");
        throw new AiProviderError("OpenRouter request timed out", 504, this.name, "TIMEOUT");
      }
      console.error("ai/openrouter: request failed", error);
      throw new AiProviderError("OpenRouter request failed", 502, this.name, "NETWORK");
    }

    recordOpenRouterQuotaResponse(model, response);

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("ai/openrouter: API error", response.status, detail.slice(0, 500));
      throw new AiProviderError("OpenRouter returned an error", response.status, this.name);
    }

    const rawPayload = await response.json().catch(() => null);
    // ⚠️ **التحقق قبل القراءة**: رد فيه `error` أو من غير `choices` =
    //    رد غير صالح ⇒ فشل مؤقت ⇒ fallback للمزوّد اللي بعده.
    let payload: AiChatPayload;
    try {
      payload = validateOpenRouterPayload(rawPayload);
    } catch (error) {
      if (error instanceof AiProviderError && error.status === 429) {
        markOpenRouterModelRateLimited(model);
      }
      throw error;
    }

    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      console.error("ai/openrouter: API response has no assistant content");
      throw new AiProviderError("OpenRouter returned an empty response", 200, this.name, "EMPTY_RESPONSE");
    }

    const usage = payload.usage as { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
    return {
      provider: this.name,
      model: typeof payload.model === "string" ? payload.model : model,
      content,
      payload,
      usage: {
        promptTokens: typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
        completionTokens: typeof usage?.completion_tokens === "number" ? usage.completion_tokens : undefined,
      },
    };
  }

  async analyzeMedia(input: AiMediaAnalysisRequest): Promise<AiChatResponse> {
    const apiKey = openrouterApiKey();
    if (!apiKey) throw new AiProviderError("OpenRouter is not configured", 503, this.name);
    const dataUrl = `data:${input.mimeType};base64,${input.data}`;
    // B4.0.2g-e: nemotron-nano-12b-v2-vl:free محذوف من كتالوج OpenRouter
    // (كان مصدر 404 دائم) — البديل المُتحقق منه في الكتالوج الحي.
    const model = "nvidia/nemotron-3.5-super-vl:free";
    if (isOpenRouterModelQuotaBlocked(model)) {
      throw new AiProviderError("OpenRouter model quota cooldown", 429, this.name, "RATE_LIMIT");
    }
    let response: Response;
    try {
      response = await fetch(OPENROUTER_CHAT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": process.env.NEXT_PUBLIC_SITE_URL?.trim() || "http://localhost:3000",
          "X-Title": "Magicly AI Core",
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: input.prompt },
                { type: "image_url", image_url: { url: dataUrl } },
              ],
            },
          ],
          temperature: 0.2,
        }),
        signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new AiProviderError("OpenRouter request timed out", 504, this.name, "TIMEOUT");
      }
      throw new AiProviderError("OpenRouter request failed", 502, this.name, "NETWORK");
    }
    recordOpenRouterQuotaResponse(model, response);

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("ai/openrouter: API error", response.status, detail.slice(0, 500));
      throw new AiProviderError("OpenRouter returned an error", response.status, this.name);
    }
    const rawPayload = await response.json().catch(() => null);
    // نفس التحقق: `error` أو من غير `choices` ⇒ فشل مؤقت (fallback).
    let payload: AiChatPayload;
    try {
      payload = validateOpenRouterPayload(rawPayload);
    } catch (error) {
      if (error instanceof AiProviderError && error.status === 429) {
        markOpenRouterModelRateLimited(model);
      }
      throw error;
    }
    const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new AiProviderError("OpenRouter returned an empty response", 200, this.name, "EMPTY_RESPONSE");
    }
    const usage = (payload as { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage;
    return { provider: this.name, model, content, payload: payload as AiChatPayload, usage: { promptTokens: usage?.prompt_tokens, completionTokens: usage?.completion_tokens } };
  }

  /**
   * توليد صور عبر chat-completions لموديلات output_modalities:image.
   * بترمي 501-style AiProviderError لما الموديل مايدعمش — لكن الوضع الطبيعي
   * إن الراوتر مايوصلش هنا أصلًا لعدم وجود موديل مجاني متحقق منه.
   */
  async generateMedia(_input: AiMediaGenerationRequest): Promise<AiMediaResult> {
    void _input;
    const apiKey = openrouterApiKey();
    if (!apiKey) throw new AiProviderError("OpenRouter is not configured", 503, this.name);
    throw new AiProviderError(
      "No verified free OpenRouter image model is registered; media routing must not reach here.",
      501,
      this.name
    );
  }
}

function mimeTypeOf(dataUrl: string): string {
  const match = /^data:([^;,]+)/.exec(dataUrl);
  return match?.[1] ?? "image/jpeg";
}
