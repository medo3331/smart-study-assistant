import type {
  AiChatPayload,
  AiChatRequest,
  AiChatResponse,
  AiFailureReasonCode,
  AiTextProvider,
} from "./types";
import { AiProviderError } from "./types";
import { isRetryableProviderStatus, withRetry } from "./provider-retry";

/**
 * FreeAI عبر واجهته OpenAI-compatible.
 * المفتاح بيتقرأ من FREEAI_API_KEY وقت الطلب، ومش بيتكتب في الكود.
 * المزود اختياري: غياب المفتاح = NOT_CONFIGURED والراوتر بيستثنيه.
 */

export const FREEAI_CHAT_URL = "https://www.freeai.com/api/v1/chat/completions";
export const DEFAULT_FREEAI_MODEL = "auto/coding:free";
export const FREEAI_TIMEOUT_MS = 30_000;
export const FREEAI_MAX_TIMEOUT_MS = 120_000;

/** مفتاح FreeAI من البيئة — بدون قيمة افتراضية أو طباعة. */
export function freeaiApiKey(): string | undefined {
  return process.env.FREEAI_API_KEY?.trim() || undefined;
}

/** مهلة الطلب مع أرضية للموديلات الاستدلالية وسقف أمان مثل باقي المزودين. */
export function resolveFreeAiTimeoutMs(requested: number | undefined, model: string): number {
  const floor = model === "auto/reasoning:free" ? 60_000 : FREEAI_TIMEOUT_MS;
  const base = typeof requested === "number" && Number.isFinite(requested) ? requested : floor;
  return Math.min(
    Math.max(Math.trunc(base), Math.min(floor, FREEAI_MAX_TIMEOUT_MS)),
    FREEAI_MAX_TIMEOUT_MS,
  );
}

function isPayload(value: unknown): value is AiChatPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type FreeAiErrorShape = {
  code?: unknown;
  message?: unknown;
};

function readFreeAiError(payload: unknown): {
  message: string;
  status: number;
  reasonCode: AiFailureReasonCode;
} {
  const error = (payload as { error?: unknown }).error;
  const record =
    typeof error === "object" && error !== null ? (error as FreeAiErrorShape) : undefined;
  const message =
    typeof error === "string"
      ? error
      : typeof record?.message === "string"
        ? record.message
        : "FreeAI returned an error payload";
  const code = typeof record?.code === "number" ? record.code : undefined;

  if (code === 429 || /rate limit|too many requests|quota|credit/i.test(message)) {
    return { message, status: 429, reasonCode: "RATE_LIMIT" };
  }
  if (code === 401 || code === 403 || code === 404) {
    return { message, status: code, reasonCode: "HTTP_STATUS" };
  }
  return { message, status: 502, reasonCode: "HTTP_STATUS" };
}

/**
 * جسم 200 لازم فيه choices؛ أي error payload أو رد فاضي بيتعامل كفشل
 * عشان الراوتر يقدر ينتقل للمرشح التالي.
 */
export function validateFreeAiPayload(payload: unknown): AiChatPayload {
  if (!isPayload(payload)) {
    throw new AiProviderError("FreeAI returned an invalid response", 502, "freeai", "NETWORK");
  }

  if ((payload as { error?: unknown }).error) {
    const { message, status, reasonCode } = readFreeAiError(payload);
    console.error("ai/freeai: error payload", status, message.slice(0, 500));
    throw new AiProviderError("FreeAI returned an error payload", status, "freeai", reasonCode);
  }

  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new AiProviderError("FreeAI response has no choices", 502, "freeai", "EMPTY_RESPONSE");
  }

  return payload;
}

export class FreeAIProvider implements AiTextProvider {
  readonly name = "freeai" as const;

  async completeChat(input: AiChatRequest): Promise<AiChatResponse> {
    const apiKey = freeaiApiKey();
    if (!apiKey) {
      console.error("ai/freeai: FREEAI_API_KEY غير معرف");
      throw new AiProviderError("FreeAI is not configured", 503, this.name);
    }

    const model = input.model ?? DEFAULT_FREEAI_MODEL;
    const retryOnRateLimit = input.retryOnRateLimit !== false;

    return withRetry(
      async () => this.completeChatOnce(input, apiKey, model),
      {
        isRetryable: (error) => {
          const status = (error as { status?: unknown } | null)?.status;
          if (!retryOnRateLimit && status === 429) return false;
          return typeof status === "number" && isRetryableProviderStatus(status);
        },
        onRetry: ({ attempt, delayMs, error }) => {
          console.warn("[ai/freeai] retrying after transient failure", {
            attempt,
            delayMs,
            status: (error as { status?: number } | null)?.status,
          });
        },
      },
    );
  }

  private async completeChatOnce(
    input: AiChatRequest,
    apiKey: string,
    model: string,
  ): Promise<AiChatResponse> {
    let response: Response;
    try {
      response = await fetch(FREEAI_CHAT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: input.messages,
          temperature: input.temperature ?? 0.7,
          ...(input.maxTokens !== undefined ? { max_tokens: input.maxTokens } : {}),
        }),
        signal: AbortSignal.timeout(resolveFreeAiTimeoutMs(input.timeoutMs, model)),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new AiProviderError("FreeAI request timed out", 504, this.name, "TIMEOUT");
      }
      console.error("ai/freeai: request failed", error);
      throw new AiProviderError("FreeAI request failed", 502, this.name, "NETWORK");
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("ai/freeai: API error", response.status, detail.slice(0, 500));
      const reasonCode: AiFailureReasonCode =
        response.status === 429
          ? "RATE_LIMIT"
          : response.status === 504
            ? "TIMEOUT"
            : "HTTP_STATUS";
      throw new AiProviderError("FreeAI returned an error", response.status, this.name, reasonCode);
    }

    const payload = validateFreeAiPayload(await response.json().catch(() => null));
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new AiProviderError("FreeAI returned an empty response", 200, this.name, "EMPTY_RESPONSE");
    }

    const usage = payload.usage as
      | { prompt_tokens?: unknown; completion_tokens?: unknown }
      | undefined;
    return {
      provider: this.name,
      model: typeof payload.model === "string" ? payload.model : model,
      content,
      payload,
      usage: {
        promptTokens: typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
        completionTokens:
          typeof usage?.completion_tokens === "number" ? usage.completion_tokens : undefined,
      },
    };
  }
}
