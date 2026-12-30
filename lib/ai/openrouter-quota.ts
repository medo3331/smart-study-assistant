/**
 * OpenRouter free-model quota signals.
 *
 * OpenRouter هو مصدر الحقيقة للكوتة. لا نخترع حدود حسابية ثابتة:
 * - نقرأ X-RateLimit-Remaining / Limit / Reset من الاستجابة.
 * - عند 429/402 أو remaining=0 نقفل الموديل فقط حتى Reset.
 * - لو الهيدر غائب نستخدم cooldown قصير قابل للتغيير عبر البيئة.
 *
 * الحالة في الذاكرة per instance؛ القفل الذاتي من OpenRouter يظل الحائط الأخير.
 * لا تحتوي هذه الوحدة على أي مفتاح أو محتوى طلبات.
 */

export type OpenRouterQuotaSnapshot = {
  modelId: string;
  remaining: number | null;
  limit: number | null;
  resetAt: number | null;
  cooldownUntil: number;
  blocked: boolean;
};

type QuotaState = Omit<OpenRouterQuotaSnapshot, "modelId" | "blocked">;

const states = new Map<string, QuotaState>();
const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_TRACKED_MODELS = 200;

function stateFor(modelId: string): QuotaState {
  let state = states.get(modelId);
  if (!state) {
    state = { remaining: null, limit: null, resetAt: null, cooldownUntil: 0 };
    states.set(modelId, state);
  }
  if (states.size > MAX_TRACKED_MODELS) {
    for (const key of states.keys()) {
      states.delete(key);
      if (states.size <= MAX_TRACKED_MODELS) break;
    }
  }
  return state;
}

function numberHeader(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Reset قد يكون relative seconds، epoch seconds/ms، أو تاريخ HTTP. */
export function parseOpenRouterResetAt(value: string | null, now = Date.now()): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    if (numeric > 1_000_000_000_000) return numeric; // epoch milliseconds
    if (numeric > 1_000_000_000) return numeric * 1000; // epoch seconds
    return now + Math.max(0, numeric) * 1000; // relative seconds
  }
  const parsedDate = Date.parse(trimmed);
  return Number.isNaN(parsedDate) ? null : parsedDate;
}

function retryAfterMs(value: string | null, now = Date.now()): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) return Math.max(0, numeric * 1000);
  const parsedDate = Date.parse(trimmed);
  return Number.isNaN(parsedDate) ? null : Math.max(0, parsedDate - now);
}

function defaultCooldownMs(): number {
  const configured = Number(process.env.OPENROUTER_QUOTA_COOLDOWN_MS);
  return Number.isFinite(configured) && configured >= 1000 ? configured : DEFAULT_COOLDOWN_MS;
}

export function isOpenRouterModelQuotaBlocked(modelId?: string | null): boolean {
  if (!modelId) return false;
  const state = states.get(modelId);
  if (!state) return false;
  if (state.cooldownUntil <= Date.now()) {
    state.cooldownUntil = 0;
    return false;
  }
  return true;
}

export function getOpenRouterQuotaSnapshot(modelId: string): OpenRouterQuotaSnapshot {
  const state = stateFor(modelId);
  return {
    modelId,
    ...state,
    blocked: isOpenRouterModelQuotaBlocked(modelId),
  };
}

export function markOpenRouterModelRateLimited(
  modelId: string,
  options?: { resetAt?: number | null; retryAfterMs?: number | null; status?: number },
): void {
  if (!modelId) return;
  const state = stateFor(modelId);
  const now = Date.now();
  const resetAt = options?.resetAt ?? null;
  const delay = resetAt !== null
    ? Math.max(0, resetAt - now)
    : options?.retryAfterMs ?? defaultCooldownMs();
  state.remaining = 0;
  state.resetAt = resetAt ?? now + delay;
  state.cooldownUntil = now + Math.max(0, delay);
}

/** يقرأ إشارات الكوتة من أي استجابة OpenRouter قبل parsing الجسم. */
export function recordOpenRouterQuotaResponse(modelId: string, response: Response): void {
  if (!modelId) return;
  const state = stateFor(modelId);
  const remaining = numberHeader(response.headers.get("x-ratelimit-remaining"));
  const limit = numberHeader(response.headers.get("x-ratelimit-limit"));
  const resetAt = parseOpenRouterResetAt(response.headers.get("x-ratelimit-reset"));
  const retryMs = retryAfterMs(response.headers.get("retry-after"));

  if (remaining !== null) state.remaining = remaining;
  if (limit !== null) state.limit = limit;
  if (resetAt !== null) state.resetAt = resetAt;

  const shouldBlock = response.status === 429 || response.status === 402 || remaining === 0;
  if (shouldBlock) {
    markOpenRouterModelRateLimited(modelId, {
      resetAt,
      retryAfterMs: retryMs,
      status: response.status,
    });
    return;
  }

  // استجابة ناجحة بهيدر remaining>0 تعني أن القفل السابق انتهى.
  state.cooldownUntil = 0;
}

/** للاختبارات فقط — لا يستخدم في مسار الإنتاج. */
export function __resetOpenRouterQuotaForTests(): void {
  states.clear();
}
