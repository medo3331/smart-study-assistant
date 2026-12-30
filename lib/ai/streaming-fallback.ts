import { recordAiUsage, type UsageStatus } from "./usage-accounting";
import { scheduleUsageRecording } from "./usage-scheduler";
import type { AiUsageContext } from "./usage-context";
import type { AiChatRequest, AiProviderName, AiTaskType } from "./types";
import { AiProviderError } from "./types";
import { isFallbackEligibleError } from "./errors";
import { streamingAdapterFor, type AiStreamChunk, type AiStreamingProvider } from "./streaming";
import { routeCandidates } from "./routing";
import {
  refundWeeklyModelQuota,
  reserveWeeklyModelQuota,
  settleWeeklyModelQuota,
  weeklyQuotaIdempotencyKey,
} from "./weekly-model-quota";

type AdapterLookup = (provider: AiProviderName) => AiStreamingProvider | undefined;
let adapterLookup: AdapterLookup = streamingAdapterFor;

/** @internal — حقن محوّلات وهمية في الاختبارات فقط. */
export function __setStreamingAdapterLookupForTests(lookup: AdapterLookup | null) {
  adapterLookup = lookup ?? streamingAdapterFor;
}

/**
 * Try streaming adapters in route-candidate order.
 * On 429 / 5xx / empty adapter, continue to the next provider.
 */
export async function* streamWithFallback(
  task: Extract<AiTaskType, "chat" | "content" | "coding" | "explain" | "tutor">,
  input: AiChatRequest,
  usage?: AiUsageContext,
): AsyncGenerator<AiStreamChunk, void, undefined> {
  const candidates = routeCandidates(task);
  const seen = new Set<string>();
  let lastError: Error | null = null;
  let attemptsMade = 0;

  const ordered: Array<{ provider: AiProviderName; model?: string }> = [];
  const excludedProviders = new Set<AiProviderName>();
  for (const c of candidates) {
    // Keep model-level candidates so a weekly quota skip can try the next
    // model. A real provider failure still excludes the rest of that provider
    // (except OpenRouter's existing per-model 429 fallback).
    const key = `${c.provider}:${c.model ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push({ provider: c.provider, model: c.model });
    }
  }
  if (ordered.length === 0) {
    // ⚠️ **من غير `gemini`** (2026-11-12): المفتاح باطل (`API_KEY_INVALID`)
    //    ⇒ نداءه بيضيّع الوقت وبيطلّع 400. شيله من سلسلة الـ fallback.
    //    (قرار المستخدم: «شيله لو مفيش مفتاح جديد» — ومفيش.)
    ordered.push({ provider: "groq" }, { provider: "nvidia" }, { provider: "openrouter" });
  }

  for (const candidate of ordered) {
    const provider = candidate.provider;
    if (excludedProviders.has(provider)) continue;
    const adapter = adapterLookup(provider);
    // 🚫 التخطي قبل أي نداء: مزوّد مش مُهيّأ / cooldown.
    //    **مش** بيستهلك رقم محاولة — وده شرط "محاولة فعلية = سطر".
    if (!adapter) continue;

    const quotaUserId = usage?.userId;
    const quotaModel = candidate.model ?? input.model;
    const quota = quotaUserId && quotaModel
      ? await reserveWeeklyModelQuota({
          userId: quotaUserId,
          modelId: quotaModel,
          idempotencyKey: weeklyQuotaIdempotencyKey(
            usage.idempotencyKey,
            provider,
            quotaModel,
            attemptsMade,
          ),
          input: { ...input, model: quotaModel },
        })
      : { allowed: true as const, reservation: null };
    if (!quota.allowed) {
      if (quota.degraded) {
        throw new AiProviderError("Weekly model quota is unavailable", 503, provider);
      }
      lastError = new AiProviderError("Weekly model quota exceeded", 429, provider, "RATE_LIMIT");
      continue;
    }
    const quotaReservation = quota.reservation;

    // 🔒 `attemptNo` ثابت للطبقة دي من هنا لحد ما المحاولة تنتهي.
    //
    // ⚠️ **السبب الحقيقي للـ bug السابق:** الـ `recordAttempt` كان بيقرا
    //    `attemptNo` المتغيّرة وقت **التنفيذ**، والكتابة بتتأجل لحد ما
    //    الـ `scheduleUsageRecording` callback تشتغل — وده بيحصل **بعد**
    //    اللوب يخلص. فكل السطور كانت بتاخد آخر قيمة للـ counter.
    //    الإصلاح: التقاط الرقم في ثابت محلي قبل النداء.
    const attemptNo = attemptsMade++;

    const startedAt = Date.now();
    // ⚠️ **لازم `async` + `await`:** المسجّل بقى `await`-based (C4.1)، يعني
    //    `scheduleUsageRecording` بترجع Promise. لو ناديناها من غير `await`
    //    هنا، الـ insert بيبقى floating promise وبيتحطم على أي error غير
    //    متوقع — وده بالظبط الـ bug اللي C4.1 اتعمل عشانه.
    const recordAttempt = async (status: UsageStatus) => {
      if (!usage) return;
      await scheduleUsageRecording(() =>
        recordAiUsage({
          userId: usage.userId ?? null,
          feature: usage.feature ?? task,
          operationId: usage.operationId,
          idempotencyKey: usage.idempotencyKey,
          attemptNo,
          provider,
          model: candidate.model ?? input.model ?? null,
          status,
          units: 1,
          latencyMs: Date.now() - startedAt,
          metadata: { path: "stream", source: usage.source, ...usage.diagnostics },
        }),
      );
    };
    try {
      let streamUsage: { promptTokens?: number; completionTokens?: number } | undefined;
      for await (const chunk of adapter.streamChat({
        ...input,
        model: candidate.model ?? input.model,
      })) {
        if (chunk.type === "end") streamUsage = chunk.usage;
        yield chunk;
      }
      await settleWeeklyModelQuota(quotaReservation, streamUsage);
      await recordAttempt("completed");
      return;
    } catch (err) {
      await refundWeeklyModelQuota(quotaReservation);
      await recordAttempt(
        err instanceof AiProviderError && err.reasonCode === "EMPTY_RESPONSE"
          ? "failed_after_response"
          : err instanceof AiProviderError
            ? "failed_no_response"
            : "error",
      );
      lastError = err as Error;
      const status = err instanceof AiProviderError ? err.status : 0;
      // B4.0.2g-d2: 400 «API key not valid» بيتعدى retryable — السلسلة تكمل
      // على مزوّد تاني بدل ما تقف. سياسة واحدة مشتركة مع راوتر النصوص.
      if (!isFallbackEligibleError(status, err instanceof Error ? err.message : undefined)) throw err;
      if (provider !== "openrouter") excludedProviders.add(provider);
      const safeMsg = lastError.message.replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]").slice(0, 80);
      console.warn(`[Stream Fallback] ${provider} failed (${status || safeMsg}), trying next…`);
    }
  }

  throw new AiProviderError(
    `All stream providers failed. Last error: ${lastError?.message ?? "unknown"}`,
    lastError instanceof AiProviderError ? lastError.status : 502,
    lastError instanceof AiProviderError ? lastError.provider : "groq"
  );
}
