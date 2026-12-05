// Deno runtime — مستثنى من tsconfig الخاص بالمشروع (Node/Next)؛ لا يحتاج @ts-nocheck.
/**
 * Magicly — Send Email Hook (Supabase Auth → Resend).
 *
 * القرار المعماري v2: Resend هو المزود الوحيد — لا primary/fallback ولا
 * circuit breaker. إضافة مزود ثانٍ مستقبلًا تعني إعادة إدخال منطق التبديل
 * صراحةً (وليس كودًا ميتًا).
 *
 * آلة حالات الـIdempotency (لكل webhook-id + recipient = لكل رسالة):
 *   processing ──► accepted            (سُجّلت ذريًا قبل الرد 200)
 *             ├─► permanent_failed     (سُجّلت ذريًا قبل الرد 200)
 *             ├─► retryable_failed     (سُجّلت ذريًا قبل الرد 503)
 *             └─► unknown              (timeout غامض — سُجّلت قبل الرد 503)
 *   - صف processing بـlease سارية ⇒ النداء المكرر يأخذ 503 (وليس 200 أبدًا).
 *   - انتهاء الـlease (crash بعد تسجيل processing) ⇒ استحواذ CAS وإعادة معالجة.
 *   - accepted/permanent_failed ⇒ أي نداء مكرر يأخذ 200 بدون إرسال جديد.
 *   - لا ضمان exactly-once: crash بعد قبول المزود وقبل تسجيل accepted ⇒ صف
 *     processing يُستعاد بعد الـlease ⇒ إرسال مكرر محتمل (at-least-once).
 *   - timeout غامض ⇒ لا fallback (لا يوجد مزود ثانٍ أصلًا) ⇒ unknown + 503
 *     ليقرر Supabase إعادة المحاولة الوحيدة الممكنة.
 *
 * العقد الزمني: ميزانية Supabase الرسمية 5 ثوانٍ للطلب كله شاملة إعادة
 * المحاولة — تسجيل الحالة النهائية يتم inline قبل الرد دائمًا (لا انتظار
 * خلفي في المسار الحرج إطلاقًا).
 *
 * يُنشر بـ --no-verify-jwt؛ الأصالة من توقيع Standard Webhooks فقط.
 * لا يُسجَّل أبدًا: OTP أو token/token_hash أو روابط تأكيد أو مفاتيح أو الحمولة الخام.
 *
 * الأسرار (أسماء فقط — تُضبط عبر `supabase secrets set`):
 *   SEND_EMAIL_HOOK_SECRET, RESEND_API_KEY,
 *   EMAIL_SENDER_ADDRESS, EMAIL_SENDER_NAME (اختياري)
 * متاح تلقائيًا: SUPABASE_URL (وSERVICE_ROLE_KEY لسجلات الحالة).
 */

import {
  PROVIDER_TIMEOUT_MS,
  TOTAL_BUDGET_MS,
  classifyNetworkFailure,
  classifyProviderResponse,
  dedupeDecision,
  finalResponse,
  aggregateOutcome,
  isKnownActionType,
  isNotifyActionType,
  leaseExpiryIso,
  responseHeaders,
  stateForAttempt,
  takeoverClaimFilter,
  type DedupeDecision,
  type EmailActionType,
  type EventState,
  type ProviderAttempt,
} from "./policy.ts";
import { buildAuthEmail } from "./templates.ts";
import { buildVerifyUrl, resolveEmailChangeMessages, verifyStandardWebhook } from "./verify.ts";

const jsonHeaders = { "Content-Type": "application/json" };

/** تسجيل آمن — حقول منظمة فقط، بلا أي قيم من الحمولة. */
function logSafe(event: Record<string, unknown>): void {
  console.log(JSON.stringify({ app: "send-email-hook", ...event }));
}

function env(name: string): string | null {
  return Deno.env.get(name)?.trim() || null;
}

/* ─────────────────────────── Supabase REST helpers ─────────────────────────── */

function restHeaders(): HeadersInit {
  const key = env("SUPABASE_SERVICE_ROLE_KEY")!;
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

/** insert مع ignore-duplicates — يعيد الصفوف المُدرجة فعلًا فقط. */
async function restInsertIgnoreDuplicates(table: string, row: Record<string, unknown>): Promise<unknown[]> {
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...restHeaders(), Prefer: "return=representation,resolution=ignore-duplicates" },
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`rest insert ${res.status}`);
  return res.json();
}

async function restSelect(table: string, query: string): Promise<unknown[]> {
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}?${query}`, {
    headers: restHeaders(),
  });
  if (!res.ok) throw new Error(`rest select ${res.status}`);
  return res.json();
}

/**
 * PATCH ذري: يعيد الصفوف المتطابقة — فراغها يعني أن الشرط لم يعد متحققًا
 * (خسرنا سباق الاستحواذ أو الحالة تغيّرت تحتنا).
 */
async function restPatchReturning(table: string, query: string, patch: Record<string, unknown>): Promise<unknown[]> {
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${table}?${query}`, {
    method: "PATCH",
    headers: { ...restHeaders(), Prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`rest patch ${res.status}`);
  return res.json();
}

/* ─────────────────────────── مزود البريد الوحيد: Resend ─────────────────────────── */

type SendInput = { to: string; subject: string; html: string; text: string };

async function sendWithResend(input: SendInput, senderEmail: string, senderName: string): Promise<ProviderAttempt> {
  const apiKey = env("RESEND_API_KEY");
  if (!apiKey) return { classification: "credentials", provider: "resend", httpStatus: 0, latencyMs: 0 };
  const started = performance.now();
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `${senderName} <${senderEmail}>`,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
    const latencyMs = Math.round(performance.now() - started);
    let messageId: string | null = null;
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { id?: string };
      messageId = body.id ?? null;
    }
    return classifyProviderResponse("resend", res.status, latencyMs, messageId);
  } catch {
    return classifyNetworkFailure("resend", Math.round(performance.now() - started));
  }
}

/* ─────────────────────────── planning الرسائل ─────────────────────────── */

type PlannedMessage = { recipient: string; token: string | null; link: string; variant: "new" | "current" };

/** يبني رسائل النداء الواحد وفق العقد الرسمي (email_change قد تنتج رسالتين). */
function planMessages(
  action: EmailActionType,
  payload: {
    user?: { email?: string | null; new_email?: string | null; user_metadata?: { full_name?: string } };
    email_data: { token?: string; token_hash?: string; token_new?: string | null; token_hash_new?: string | null; redirect_to?: string; site_url?: string };
  },
  siteUrlFallback: string,
): { mode: "ok" | "invalid"; messages: PlannedMessage[] } {
  const emailData = payload.email_data;
  const siteUrl = emailData.site_url || siteUrlFallback;

  if (action === "email_change") {
    const resolved = resolveEmailChangeMessages({
      user: { email: payload.user?.email ?? null, new_email: payload.user?.new_email ?? null },
      email_data: {
        token: emailData.token ?? "",
        token_hash: emailData.token_hash ?? "",
        token_new: emailData.token_new ?? null,
        token_hash_new: emailData.token_hash_new ?? null,
        redirect_to: emailData.redirect_to ?? "",
        site_url: siteUrl,
      },
    });
    if (resolved.mode === "invalid") return { mode: "invalid", messages: [] };
    return {
      mode: "ok",
      messages: resolved.messages.map((m) => ({
        recipient: m.recipient,
        token: m.token,
        variant: m.variant,
        link: buildVerifyUrl({
          site_url: siteUrl,
          token_hash: m.tokenHash,
          email_action_type: "email_change",
          redirect_to: emailData.redirect_to ?? "",
        }),
      })),
    };
  }

  const recipient = payload.user?.email ?? null;
  if (!recipient) return { mode: "invalid", messages: [] };

  if (isNotifyActionType(action)) {
    // إشعارات أمنية — لا token ولا رابط تحقق؛ رابط الموقع فقط.
    return { mode: "ok", messages: [{ recipient, token: null, variant: "new", link: siteUrl }] };
  }

  const token = emailData.token || null;
  const tokenHash = emailData.token_hash || "";
  if (!tokenHash && !token) return { mode: "invalid", messages: [] };
  return {
    mode: "ok",
    messages: [
      {
        recipient,
        token,
        variant: "new",
        link: tokenHash
          ? buildVerifyUrl({ site_url: siteUrl, token_hash: tokenHash, email_action_type: action, redirect_to: emailData.redirect_to ?? "" })
          : siteUrl,
      },
    ],
  };
}

/* ─────────────────────────── idempotency لكل رسالة ─────────────────────────── */

type ClaimResult =
  | { kind: "claimed"; attemptCount: number }
  | { kind: "skip"; status: 200 }
  | { kind: "in_flight" };

/**
 * ضمان حيازة ذرية لحق إرسال رسالة (webhook-id, recipient):
 * insert processing + lease ⇒ تعارض ⇒ قراءة الحالة ⇒ قرار ⇒ استحواذ CAS.
 */
async function claimMessage(
  hookRequestId: string,
  recipient: string,
  action: EmailActionType,
  userId: string | null,
  nowMs: number,
): Promise<ClaimResult> {
  const inserted = await restInsertIgnoreDuplicates("email_delivery_events", {
    hook_request_id: hookRequestId,
    recipient,
    email_action_type: action,
    outcome: "processing",
    lease_expires_at: leaseExpiryIso(nowMs),
    attempt_count: 1,
    recipient_domain: recipient.split("@")[1] ?? null,
    user_id: userId,
  });
  if (inserted.length > 0) return { kind: "claimed", attemptCount: 1 };

  // تعارض — الصف موجود: نقرأ حالته الفعلية بدل افتراض أي شيء.
  const rows = await restSelect(
    "email_delivery_events",
    `select=outcome,lease_expires_at,attempt_count&hook_request_id=eq.${encodeURIComponent(hookRequestId)}&recipient=eq.${encodeURIComponent(recipient)}`,
  );
  const existing = rows[0] as { outcome: string; lease_expires_at: string | null; attempt_count: number } | undefined;
  const decision: DedupeDecision = dedupeDecision(
    existing ? { outcome: existing.outcome, lease_expires_at: existing.lease_expires_at } : null,
    Date.now(),
  );
  switch (decision.action) {
    case "skip":
      return { kind: "skip", status: decision.status };
    case "in_flight":
      return { kind: "in_flight" };
    case "fresh":
      // سباق نادر (حُذف الصف بين insert وselect) — نعامله كإرسال جديد.
      return { kind: "claimed", attemptCount: 1 };
    case "takeover": {
      if (!existing) return { kind: "in_flight" };
      // استحواذ CAS: الشرط يفشل تلقائيًا لو سبقنا نداء متزامن (lease تجدّد).
      const reclaimed = await restPatchReturning(
        "email_delivery_events",
        takeoverClaimFilter(hookRequestId, recipient, new Date().toISOString()),
        {
          outcome: "processing",
          lease_expires_at: leaseExpiryIso(Date.now()),
          attempt_count: (existing.attempt_count ?? 0) + 1,
          error_code: null,
          completed_at: null,
        },
      );
      return reclaimed.length > 0 ? { kind: "claimed", attemptCount: (existing.attempt_count ?? 0) + 1 } : { kind: "in_flight" };
    }
  }
}

/** تسجيل الحالة النهائية inline — قبل الرد دائمًا. true = سُجّلت فعلًا. */
async function recordFinal(
  hookRequestId: string,
  recipient: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const rows = await restPatchReturning(
    "email_delivery_events",
    `hook_request_id=eq.${encodeURIComponent(hookRequestId)}&recipient=eq.${encodeURIComponent(recipient)}`,
    patch,
  );
  return rows.length > 0;
}

/* ─────────────────────────── الحدث الرئيسي ─────────────────────────── */

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("method not allowed", { status: 400, headers: jsonHeaders });
  }

  const hookSecret = env("SEND_EMAIL_HOOK_SECRET");
  const rawPayload = await req.text();

  // ١) الأصالة قبل أي شيء — بدون توقيع صالح لا يُقرأ الطلب ولا يُسجَّل حدث.
  const verification = await verifyStandardWebhook(
    {
      "webhook-id": req.headers.get("webhook-id"),
      "webhook-timestamp": req.headers.get("webhook-timestamp"),
      "webhook-signature": req.headers.get("webhook-signature"),
    },
    rawPayload,
    hookSecret,
    Date.now(),
  );
  if (!verification.ok) {
    logSafe({ event: "signature_rejected", reason: verification.reason });
    return new Response(JSON.stringify({ error: "invalid signature" }), { status: 401, headers: jsonHeaders });
  }

  type HookPayload = {
    user?: { id?: string; email?: string | null; new_email?: string | null; user_metadata?: { full_name?: string } };
    email_data?: Record<string, string>;
  };
  let payload: HookPayload;
  try {
    payload = JSON.parse(rawPayload) as HookPayload;
  } catch {
    logSafe({ event: "bad_payload" });
    return new Response(JSON.stringify({ error: "bad payload" }), { status: 400, headers: jsonHeaders });
  }

  const emailData = payload.email_data;
  const action = (emailData?.email_action_type ?? "") as string;
  if (!emailData || !isKnownActionType(action)) {
    // نوع غير معروف ضمن الـenum: نرد 200 حتى لا نُفشل تدفق Auth لأصل ما نعالجه.
    logSafe({ event: "unsupported_action", action: action || "missing" });
    return new Response("{}", { status: 200, headers: jsonHeaders });
  }

  const hookRequestId = req.headers.get("webhook-id") ?? crypto.randomUUID();
  const startedAll = performance.now();
  const senderEmail = env("EMAIL_SENDER_ADDRESS");
  const senderName = env("EMAIL_SENDER_NAME") ?? "ماجيكلي";

  if (!senderEmail) {
    // إعداد ناقص — 503 قابل لإعادة المحاولة (وليس 200) حتى لا تضيع الرسالة صامتة.
    logSafe({ event: "sender_not_configured", action });
    const response = finalResponse("retryable_failed", false);
    return new Response(JSON.stringify({ error: "sender not configured" }), {
      status: response.status,
      headers: { ...jsonHeaders, ...responseHeaders(response) },
    });
  }

  // ٢) planning الرسائل (email_change قد تنتج رسالتين بالـmapping المعكوس الرسمي).
  const plan = planMessages(action, payload, env("SUPABASE_URL") ?? "");
  if (plan.mode === "invalid" || plan.messages.length === 0) {
    logSafe({ event: "unplannable_message", action });
    return new Response("{}", { status: 200, headers: jsonHeaders });
  }

  // ٣) معالجة كل رسالة: حيازة ذرية → إرسال عبر Resend → تسجيل inline قبل الرد.
  const states: EventState[] = [];
  let recordLost = false; // قبول المزود لكن تعذّر تسجيل accepted — نرد 503 احتياطًا

  for (const message of plan.messages) {
    let claim: ClaimResult;
    try {
      claim = await claimMessage(hookRequestId, message.recipient, action, payload.user?.id ?? null, Date.now());
    } catch (err) {
      // تعذر التحقق من الازدواج: نكمل بالإرسال (at-least-once أفضل من لا-إرسال)
      // لكن نصرح بذلك في اللوج الآمن.
      logSafe({ event: "dedup_check_failed", action, detail: err instanceof Error ? err.message : "unknown" });
      claim = { kind: "claimed", attemptCount: 0 };
    }

    if (claim.kind === "skip") {
      logSafe({ event: "duplicate_skipped", action, outcome_state: "already_final" });
      states.push("accepted"); // الصف في حالة نهائية مقبولة — الرد 200 صحيح
      continue;
    }
    if (claim.kind === "in_flight") {
      logSafe({ event: "in_flight_backoff", action });
      states.push("retryable_failed"); // 503 + Retry-After — لا نعتبره نجاحًا ولا نرسل مكررًا
      continue;
    }

    // قالب الرسالة من الحمولة الموقعة (القيم داخل الرسالة فقط — لا لوج).
    const { subject, html, text } = buildAuthEmail({
      action,
      variant: message.variant,
      verifyUrl: message.link,
      token: message.token,
      displayName: payload.user?.user_metadata?.full_name ?? null,
    });
    const sendInput: SendInput = { to: message.recipient, subject, html, text };

    // ميزانية متبقية — محاولة مزود تحتاج سقفها الكامل + هامش صغير.
    const remainingMs = TOTAL_BUDGET_MS - (performance.now() - startedAll);
    if (remainingMs < PROVIDER_TIMEOUT_MS + 100) {
      if (claim.kind === "claimed" && claim.attemptCount > 0) {
        // نحرر الحيازة فورًا بحالة retryable_failed ليمكن للنداء التالي الاستحواذ.
        await recordFinal(hookRequestId, message.recipient, {
          outcome: "retryable_failed",
          error_code: "BUDGET_EXHAUSTED",
          completed_at: new Date().toISOString(),
        }).catch(() => {
          recordLost = true;
        });
      }
      states.push("retryable_failed");
      continue;
    }

    const attempt = await sendWithResend(sendInput, senderEmail, senderName);
    const state = stateForAttempt(attempt);
    states.push(state);

    // ٤) تسجيل الحالة النهائية **قبل الرد** — waitUntil للـtelemetry فقط.
    try {
      const recorded = await recordFinal(hookRequestId, message.recipient, {
        outcome: state,
        provider: attempt.provider,
        http_status: "httpStatus" in attempt ? attempt.httpStatus : null,
        provider_message_id: attempt.classification === "accepted" ? attempt.messageId : null,
        error_code: attempt.classification,
        latency_ms: attempt.latencyMs,
        completed_at: new Date().toISOString(),
      });
      if (!recorded) recordLost = true; // الحالة النهائية لم تلمس صفًا — نرد 503 احتياطًا
    } catch {
      recordLost = true;
    }
  }

  // ٥) الرد النهائي — مبني على الحالات المسجّلة فعلًا.
  const aggregate: EventState = recordLost ? "unknown" : aggregateOutcome(states);
  const response = finalResponse(aggregate, recordLost);

  logSafe({
    event: "processed",
    action,
    messages: plan.messages.length,
    aggregate,
    record_lost: recordLost,
    total_ms: Math.round(performance.now() - startedAll),
  });

  return new Response(aggregate === "accepted" ? "{}" : JSON.stringify({ error: "email delivery not confirmed" }), {
    status: response.status,
    headers: responseHeaders(response),
  });
});
