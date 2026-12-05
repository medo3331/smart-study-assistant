/**
 * سياسة الفشل لـ Send Email Hook — منطق نقي بلا أي اعتماديات بيئة
 * (Deno/Node)، عشان تُختبر مباشرة في vitest.
 *
 * القرار المعماري v2: **Resend هو المزود الوحيد** في هذه المرحلة — لا
 * primary/fallback ولا circuit breaker. إضافة مزود ثانٍ مستقبلًا تعني
 * إعادة إدخال منطق التبديل صراحةً في هذه الوحدة (وليس كودًا ميتًا اليوم).
 *
 * العقد المؤكد من وثائق Supabase الرسمية (auth hooks):
 *   - ميزانية إجمالية 5 ثوانٍ للطلب كله، شاملة أي إعادة محاولة.
 *   - إعادة المحاولة فقط عند 429/503 مع Retry-After غير فارغ (عمليًا محاولة
 *     واحدة إضافية).
 *   - 400/403 تتحول إلى 500 غير قابل لإعادة المحاولة — الرسالة تضيع.
 *   - لا ضمان exactly-once عبر مزود خارجي؛ الهدف at-least-once مع تقليل
 *     الازدواج قدر الإمكان (idempotency بـ webhook-id + recipient).
 */

/** ميزانية الطلب الكلية (حد Supabase الرسمي 5s — نحتفظ بهامش). */
export const TOTAL_BUDGET_MS = 4800;
/** سقف زمني صارم لكل نداء مزود. */
export const PROVIDER_TIMEOUT_MS = 1500;

/**
 * مهلة الـlease لآلة الحالات: كم يبقى الصف في حالة processing قبل أن يُعتبر
 * نتيجة محاولة منهارة (crash) ويُسمح باستعادته عبر CAS.
 * يجب أن تتجاوز أسوأ حالة معالجة (مزود واحد 1.5s + هامش) وتبقى قصيرة بما
 * يكفي لاستعادة سريعة.
 */
export const LEASE_MS = 10_000;

/**
 * قائمة email_action_type الرسمية من schema توثيق Supabase (send-email-hook):
 * 7 أنواع تحمل روابط/أكواد + 7 أنواع إشعارات أمنية فقط.
 */
export const LINK_ACTION_TYPES = [
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
  "reauthentication",
] as const;
export const NOTIFY_ACTION_TYPES = [
  "password_changed_notification",
  "email_changed_notification",
  "phone_changed_notification",
  "identity_linked_notification",
  "identity_unlinked_notification",
  "mfa_factor_enrolled_notification",
  "mfa_factor_unenrolled_notification",
] as const;
export const ALL_ACTION_TYPES = [...LINK_ACTION_TYPES, ...NOTIFY_ACTION_TYPES] as const;

export type LinkActionType = (typeof LINK_ACTION_TYPES)[number];
export type NotifyActionType = (typeof NOTIFY_ACTION_TYPES)[number];
export type EmailActionType = (typeof ALL_ACTION_TYPES)[number];

export function isKnownActionType(action: string): action is EmailActionType {
  return (ALL_ACTION_TYPES as readonly string[]).includes(action);
}
export function isNotifyActionType(action: string): action is NotifyActionType {
  return (NOTIFY_ACTION_TYPES as readonly string[]).includes(action);
}

export type ProviderName = "resend";

/** نتيجة نداء مزود واحدة — مصنفة بحسب أثرها على القرار. */
export type ProviderAttempt =
  | { classification: "accepted"; provider: ProviderName; messageId: string | null; latencyMs: number }
  /** طلب تالف أو مستلم غير صالح — إعادة المحاولة مع أي مزود عبث. */
  | { classification: "permanent"; provider: ProviderName; httpStatus: number; latencyMs: number }
  /** credentials فاسدة — الطلب سليم. */
  | { classification: "credentials"; provider: ProviderName; httpStatus: number; latencyMs: number }
  /** ضغط/عطل مؤقت عند المزود. */
  | { classification: "temporary"; provider: ProviderName; httpStatus: number; latencyMs: number }
  /** انقطاع شبكة/مهلة — **النتيجة مجهولة**: قد يكون المزود قبل الرسالة فعلًا. */
  | { classification: "timeout_unknown"; provider: ProviderName; latencyMs: number };

export function isAccepted(attempt: ProviderAttempt): boolean {
  return attempt.classification === "accepted";
}

/**
 * تصنيف استجابة Resend emails API (Bearer auth).
 * - 2xx = accepted.
 * - 401/403 = credentials (مفتاح فاسد).
 * - 429/5xx = temporary (ضغط/عطل — Resend قد يرجع 429 مع rate limit).
 * - ما عدا ذلك (400/422 …) = permanent (طلب تالف أو مستلم غير صالح).
 */
export function classifyProviderResponse(
  provider: ProviderName,
  httpStatus: number,
  latencyMs: number,
  messageId: string | null,
): ProviderAttempt {
  if (httpStatus >= 200 && httpStatus < 300) {
    return { classification: "accepted", provider, messageId, latencyMs };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return { classification: "credentials", provider, httpStatus, latencyMs };
  }
  if (httpStatus === 429 || httpStatus >= 500) {
    return { classification: "temporary", provider, httpStatus, latencyMs };
  }
  return { classification: "permanent", provider, httpStatus, latencyMs };
}

/** فشل شبكة/مهلة — النتيجة مجهولة دائمًا مهما كان سبب الـAbortError. */
export function classifyNetworkFailure(provider: ProviderName, latencyMs: number): ProviderAttempt {
  return { classification: "timeout_unknown", provider, latencyMs };
}

export type HookHttpResponse = { status: number; retryAfter: string | null };

/**
 * الرد الذي نرجعه لـSupabase Auth بناءً على الحالة النهائية.
 * - نجاح: 200.
 * - فشل نهائي (permanent): 200 أيضًا — إعادة المحاولة على عنوان ميت أو طلب
 *   تالف عبث وتضييع محاولات الـhook الوحيدة.
 * - كل ما عدا ذلك (مؤقت/credentials/مجهول): 503 + Retry-After غير فارغ
 *   ليستدعي Supabase إعادة المحاولة وفق عقده.
 */
export function hookResponseFor(finalAttempt: ProviderAttempt | null): HookHttpResponse {
  if (finalAttempt && (finalAttempt.classification === "accepted" || finalAttempt.classification === "permanent")) {
    return { status: 200, retryAfter: null };
  }
  // Retry-After قيمة غير فارغة إلزامية حتى لو غير معتمدة RFC7231 بالكامل في Supabase.
  return { status: 503, retryAfter: "true" };
}

/**
 * هيدرات الرد الإلزامية: **كل** الردود — بما فيها 200 — يجب أن تحمل
 * Content-Type: application/json (Supabase Auth يرفض استجابة Hook بلا
 * Content-Type بخطأ hook_payload_invalid_content_type).
 * ردود 429/503 تضيف فوق ذلك Retry-After غير فارغ (عقد Supabase).
 */
export function responseHeaders(res: HookHttpResponse): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (res.status !== 200) {
    headers["Retry-After"] = res.retryAfter && res.retryAfter.length > 0 ? res.retryAfter : "true";
  }
  return headers;
}

// ---------------------------------------------------------------------------
// آلة حالات الـIdempotency (لكل webhook-id + recipient = لكل رسالة)
// ---------------------------------------------------------------------------

export type EventState =
  | "processing"
  | "accepted"
  | "permanent_failed"
  | "retryable_failed"
  | "unknown";

export type ExistingEvent = { outcome: string; lease_expires_at: string | null } | null;

export type DedupeDecision =
  | { action: "fresh" }
  | { action: "skip"; status: 200 }
  | { action: "in_flight"; status: 503 }
  | { action: "takeover" };

export function leaseExpiryIso(nowMs: number): string {
  return new Date(nowMs + LEASE_MS).toISOString();
}

/**
 * قرار المواجهة مع صف موجود مسبقًا لنفس (webhook-id, recipient):
 * - accepted              -> skip 200 (لا إرسال ثاني أبدًا).
 * - permanent_failed      -> skip 200 (إعادة المحاولة لن تنجح).
 * - processing + lease فعّال -> in_flight 503 (طلب قيد التنفيذ — ليس نجاحًا ولا إعادة إرسال).
 * - processing + lease منتهي -> takeover (المحاولة السابقة انهارت بعد تسجيل processing).
 * - retryable_failed / unknown -> takeover (إعادة الإرسال آمنة هنا).
 * - حالة غير معروفة       -> in_flight 503 دفاعيًا (ممنوع 200 لمجرد وجود الصف).
 */
export function dedupeDecision(existing: ExistingEvent, nowMs: number): DedupeDecision {
  if (!existing) return { action: "fresh" };
  switch (existing.outcome) {
    case "accepted":
    case "permanent_failed":
      return { action: "skip", status: 200 };
    case "processing": {
      const lease = existing.lease_expires_at ? Date.parse(existing.lease_expires_at) : 0;
      return lease > nowMs ? { action: "in_flight", status: 503 } : { action: "takeover" };
    }
    case "retryable_failed":
    case "unknown":
      return { action: "takeover" };
    default:
      return { action: "in_flight", status: 503 };
  }
}

/**
 * CAS (compare-and-swap) PostgREST filter to atomically claim a row for
 * reprocessing. Two concurrent claims of the same expired row: the second
 * PATCH re-evaluates the WHERE after the first commits (lease valid again)
 * and matches 0 rows — the loser must back off.
 */
export function takeoverClaimFilter(
  hookRequestId: string,
  recipient: string,
  nowIso: string,
): string {
  return (
    `and(hook_request_id.eq.${encodeURIComponent(hookRequestId)},` +
    `recipient.eq.${encodeURIComponent(recipient)},` +
    `or(and(outcome.eq.processing,lease_expires_at.lt.${nowIso}),` +
    `outcome.in.(retryable_failed,unknown)))`
  );
}

/** تحويل نتيجة محاولة الإرسال إلى الحالة المُخزَّنة. */
export function stateForAttempt(attempt: ProviderAttempt | null): EventState {
  if (!attempt) return "retryable_failed"; // لم تُحاول أصلًا (نفاد الميزانية مثلًا)
  switch (attempt.classification) {
    case "accepted":
      return "accepted";
    case "permanent":
      return "permanent_failed";
    case "credentials":
    case "temporary":
      return "retryable_failed";
    case "timeout_unknown":
      return "unknown";
  }
}

/**
 * تجميع أسوأ حالة عبر رسائل النداء الواحد (Secure Email Change = رسالتان):
 * أي accepted يفوز على الفشل (200؛ إعادة المحاولة ستكرر المقبولة)، وunknown
 * يفوز على retryable (503 في الحالتين لكن unknown أصدق حالة تُخزَّن).
 */
export function aggregateOutcome(states: EventState[]): EventState {
  if (states.length === 0) return "retryable_failed";
  if (states.includes("accepted")) return "accepted";
  if (states.includes("unknown")) return "unknown";
  if (states.includes("retryable_failed")) return "retryable_failed";
  return "permanent_failed";
}

/**
 * الرد النهائي للنداء كله: يُبنى من الحالات المسجّلة فعلًا في قاعدة البيانات.
 * recordLost=true (قبول المزود لكن تعذّر تسجيل الحالة) يجبر 503 — نفضّل
 * إعادة محاولة Supabase (وازدواج محتمل) على الرد 200 ورسالة بلا حالة موثوقة.
 */
export function finalResponse(aggregate: EventState, recordLost: boolean): HookHttpResponse {
  if (recordLost) return { status: 503, retryAfter: "true" };
  return hookResponseFor(
    aggregate === "accepted"
      ? classifyProviderResponse("resend", 200, 0, null)
      : aggregate === "permanent_failed"
        ? classifyProviderResponse("resend", 400, 0, null)
        : aggregate === "unknown"
          ? classifyNetworkFailure("resend", 0)
          : classifyProviderResponse("resend", 503, 0, null),
  );
}
