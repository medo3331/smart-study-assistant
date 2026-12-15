/**
 * Phase H + Phase B + Phase C — AI Credit Guard (shared helper)
 *
 * القاعدة الذهبية: Client requests an action. Server decides whether it is allowed and what it costs.
 * — Entitlement check BEFORE reserve (403 does not consume credit)
 * — Rate limits BEFORE reserve (429 does not consume credit)
 * — Reserve is server-generated requestId, NOT client-provided
 * — 1 request = 1 credit; failure/refund is idempotent
 *
 * Phase A: 10 text/3h, 6 vision/5h
 * Phase B: per-model (super 5/24h, ultra 3/24h) + per-agent (quiz 8/3h etc) — abstraction آمنة
 * Phase C: Guest 5/24h via anonymous userId
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getModelAccessPolicy } from "./model-access";
import {
  checkAiRateLimit,
  buildRateLimitBody,
  checkModelRateLimit,
  buildModelRateLimitBody,
  checkAgentRateLimit,
  buildAgentRateLimitBody,
  checkGuestRateLimit,
  buildGuestRateLimitBody,
  isKnownAgentLimit,
} from "./rate-limit";

export type GuardResult =
  | { ok: true; refId: string }
  | { ok: false, response: Response };

/**
 * الراوتات اللي بتبعت **اسم مهمة** بدل modelId للحارس (زي "chat") — بتتحول
 * للموديل الأساسي الحر لنفس المهمة (نفس أول مرشح في routeCandidates).
 * ⚠️ من غير التحويل ده: getModelAccessPolicy("chat") موديل مجهول ⇒ مقفل
 * افتراضيًا ⇒ 403 MODEL_ACCESS_REQUIRED لكل مستخدم من غير صلاحية.
 */
const TASK_MODEL_ALIAS: Record<string, string> = {
  chat: "openai/gpt-oss-20b",
  /** TTS وOCR — موديلات مزوّدين مش في الـregistry: محاسبتها بالكريدت
      (cost) مش بصلاحية موديل — من غير التحويل ده بيرجع 403 للكل. */
  eleven_multilingual_v2: "openai/gpt-oss-20b",
  ocr: "openai/gpt-oss-20b",
};

function serverRequestId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof (crypto as unknown as { randomUUID?: () => string }).randomUUID === "function") {
      return (crypto as unknown as { randomUUID: () => string }).randomUUID!();
    }
  } catch {}
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ---------------------------------------------------------------------------
 * P0-1 — عقد استجابة `reserve_ai_credit` الحقيقي
 *
 * الدالة الحية (SECURITY DEFINER — RETURNS TABLE(success, already_existed, balance))
 * **لا ترمي استثناءً** عند نقص الرصيد أو بلوغ سقف الحجوزات — ترجع صفًا
 * `success=false` بصمت. لذلك `error = null` **ليس** دليلًا على نجاح الحجز،
 * وأي استجابة لا تثبت `success=true` يجب أن تمنع تنفيذ مزود AI.
 * ------------------------------------------------------------------------ */

export type ReserveInterpretation =
  | { ok: true; duplicate: boolean }
  | { ok: false; kind: "insufficient" | "reserve_rate_limited" | "failed"; message: string };

type ReserveRpcResult = { error?: unknown; data?: unknown } | null | undefined;

/** يفسر استجابة `reserve_ai_credit` (شكل الحي + الأشكال القديمة) — أي استجابة غير مثبتة النجاح = فشل. */
export function interpretReserveResult(res: ReserveRpcResult, cost: number): ReserveInterpretation {
  const err = (res as { error?: { message?: string } | null } | null)?.error ?? null;
  const msg = (err as { message?: string } | null)?.message || "";
  if (err) {
    // شكل قديم (migration لم تُطبَّق): الدالة ترمي استثناء نصيًا
    if (/insufficient/i.test(msg)) {
      return { ok: false, kind: "insufficient", message: msg };
    }
    // الحجز المكرر بنفس المرجع = محجوز بالفعل (idempotency على مستوى القاعدة)
    const isDuplicateRef =
      msg.includes("duplicate key") ||
      msg.includes("ai_credit_ledger_user_reason_ref_unique") ||
      msg.includes("unique constraint");
    if (isDuplicateRef) return { ok: true, duplicate: true };
    return { ok: false, kind: "failed", message: msg };
  }
  const raw = (res as { data?: unknown } | null)?.data;
  const row = (
    Array.isArray(raw)
      ? (raw[0] as { success?: unknown; balance?: unknown } | undefined)
      : (raw as { success?: unknown; balance?: unknown } | null | undefined)
  );
  if (!row || typeof row !== "object" || typeof row.success !== "boolean") {
    // استجابة ناقصة/غير متوقعة — لا يمكن إثبات نجاح الحجز
    return { ok: false, kind: "failed", message: "reserve_ai_credit: unexpected response shape" };
  }
  if (row.success) return { ok: true, duplicate: false };
  const balance = typeof row.balance === "number" ? row.balance : null;
  if (balance !== null && balance < cost) {
    return { ok: false, kind: "insufficient", message: `insufficient credits (balance ${balance}, required ${cost})` };
  }
  if (balance !== null) {
    // رصيد كافٍ لكن success=false ⇒ سقف الحجوزات (10/3h) داخل الدالة
    return { ok: false, kind: "reserve_rate_limited", message: "reserve window limit reached" };
  }
  return { ok: false, kind: "failed", message: "reserve_ai_credit: rejected without balance info" };
}


/**
 * Guard: entitlement (403 before reserve) + all rate limits (429 before reserve) + reserve 1 credit (402 if insufficient)
 */
export async function guardAiAccessAndReserve(
  supabase: SupabaseClient,
  userId: string | null,
  requestedModelId: string,
  opts?: {
    isVisionOrFile?: boolean;
    isAnonymous?: boolean;
    agentId?: string | null;
    cost?: number;
    /**
     * تخطّي حد النافذة العام للمستخدم (Phase A: 30 نص/2h) — **للمسارات التي
     * تملك حدًا منزلقًا خاصًا بها فقط** (الشات: 100 رسالة/5 ساعات عبر
     * lib/ai/chat-usage.ts). لا يلغي حدود الموديل/الوكيل/الزائر ولا حجز
     * المحفظة. استخدامه بدون حد بديل يفتح ثغرة عنفة — ممنوع.
     */
    skipUserWindowLimit?: boolean;
    /**
     * 🔑 مرجع الحجز — **اختياري**.
     *
     * ⚠️ **ليه مهم**: `reserve_ai_credit` **idempotent على `p_ref_id`** —
     *    لو نفس المرجع اتحجز قبل كده، الراوت بيرجّع `already_existed`
     *    و**مش بيخصم تاني**.
     *
     *    فالمسارات اللي بتعمل **عدة طلبات كتير لنفس العملية** (زي
     *    «الشرح المكثف» — كل جزء طلب مستقل) بتقدر تبعت نفس المرجع
     *    ⇒ **كريدت واحد للعملية كلها** بدل واحد لكل جزء.
     *
     * ⚠️ **لازم يكون:** (أ) ثابت عبر الطلبات بتاع العملية الواحدة،
     *    (ب) **مختلف** بين عمليتين مختلفتين — وإلا العميل هيعيد
     *    التوليد مجاناً. (ج) مربوط بـ process عشان مايتحبسش لمستخدم تاني.
     *
     * ⚠️ **لو اترك**: كل طلب بيحجز كريدت مستقل (السلوك القديم).
     */
    refId?: string;
  },
): Promise<GuardResult> {
  const modelId = TASK_MODEL_ALIAS[requestedModelId] ?? requestedModelId;
  const policy = getModelAccessPolicy(modelId);
  const isAnonymous = Boolean(opts?.isAnonymous);
  const cost = Math.max(1, Math.floor(Number(opts?.cost ?? 1)));


  // ---- Phase C: Guest Rate Limit (Anonymous 5/24h) ----
  if (isAnonymous && userId) {
    const guestRate = await checkGuestRateLimit(supabase, userId);
    if (!guestRate.allowed) {
      // فشل بنية تحتية ⇒ 503 (ليس 429) — المزود المدفوع لا يُستدعى إطلاقًا
      if ("degraded" in guestRate) {
        return {
          ok: false,
          response: new Response(
            JSON.stringify({
              ok: false,
              code: "RATE_LIMIT_UNAVAILABLE" as const,
              error: "تعذّر التحقق من حدود الاستخدام حاليًا. حاول بعد قليل.",
            }),
            { status: 503, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
          ),
        };
      }
      const body = buildGuestRateLimitBody(guestRate);
      return {
        ok: false,
        response: new Response(JSON.stringify(body), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": String(guestRate.retryAfter) },
        }),
      };
    }
  }

  // ---- Phase A: Per-User Rate Limit (BEFORE entitlement/credit) — 429 ----
  // skipUserWindowLimit: المسار يفرض حده المنزلق الخاص قبل الحارس (الشات:
  // consume_chat_message_slot 100/5h) — فلا نُحتّه مرتين بحدّين مختلفين.
  if (userId && !isAnonymous && !opts?.skipUserWindowLimit) {
    const rate = await checkAiRateLimit(supabase, userId, { isVisionOrFile: opts?.isVisionOrFile ?? false });
    if (!rate.allowed) {
      // فشل بنية تحتية ⇒ 503 (ليس 429) — المزود المدفوع لا يُستدعى
      if ("degraded" in rate) {
        return {
          ok: false,
          response: new Response(
            JSON.stringify({ ok: false, code: "RATE_LIMIT_UNAVAILABLE" as const, error: "تعذّر التحقق من حدود الاستخدام حاليًا. حاول بعد قليل." }),
            { status: 503, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
          ),
        };
      }
      const body = buildRateLimitBody(rate);
      return {
        ok: false,
        response: new Response(JSON.stringify(body), {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(rate.retryAfter),
          },
        }),
      };
    }
  }

  // ---- Phase B: Per-Model Rate Limit (BEFORE reserve) — 429 ----
  if (userId && !isAnonymous) {
    const modelRate = await checkModelRateLimit(supabase, userId, modelId);
    if (!modelRate.allowed) {
      // فشل بنية تحتية ⇒ 503 — لا مزود AI
      if ("degraded" in modelRate) {
        return {
          ok: false,
          response: new Response(
            JSON.stringify({ ok: false, code: "RATE_LIMIT_UNAVAILABLE" as const, error: "تعذّر التحقق من حدود الاستخدام حاليًا. حاول بعد قليل." }),
            { status: 503, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
          ),
        };
      }
      const body = buildModelRateLimitBody(modelRate);
      return {
        ok: false,
        response: new Response(JSON.stringify(body), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": String(modelRate.retryAfter) },
        }),
      };
    }
  }

  // ---- Phase B: Per-Agent Rate Limit (abstraction آمنة) ----
  const agentId = opts?.agentId ?? null;
  if (agentId && isKnownAgentLimit(agentId) && userId && !isAnonymous) {
    const agentRate = await checkAgentRateLimit(supabase, userId, agentId);
    if (!agentRate.allowed) {
      // فشل بنية تحتية ⇒ 503 — لا مزود AI
      if ("degraded" in agentRate) {
        return {
          ok: false,
          response: new Response(
            JSON.stringify({ ok: false, code: "RATE_LIMIT_UNAVAILABLE" as const, error: "تعذّر التحقق من حدود الاستخدام حاليًا. حاول بعد قليل." }),
            { status: 503, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
          ),
        };
      }
      const body = buildAgentRateLimitBody(agentRate);
      return {
        ok: false,
        response: new Response(JSON.stringify(body), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": String(agentRate.retryAfter) },
        }),
      };
    }
  }

  // ---- Entitlement gate (BEFORE reserve) — 0 credit consumed on 403 ----
  if (policy.access === "entitlement" && policy.entitlement) {
    if (!userId) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({
            ok: false,
            error: "هذا النموذج يتطلب تسجيل دخول وصلاحية. اشترِها من المتجر.",
            code: "MODEL_ACCESS_REQUIRED",
            model: modelId,
            required: policy.entitlement,
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        ),
      };
    }
    // Anonymous cannot have entitlement — already blocked above, but double-check
    if (isAnonymous) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({
            ok: false,
            error: "هذا النموذج يتطلب حساب مسجل وصلاحية. سجّل حسابك أولاً.",
            code: "MODEL_ACCESS_REQUIRED",
            model: modelId,
            required: policy.entitlement,
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        ),
      };
    }
    const { data: has, error } = await supabase.rpc("has_entitlement", {
      p_user_id: userId,
      p_kind: policy.entitlement.kind,
      p_value: policy.entitlement.value,
    });
    if (error) {
      return {
        ok: false,
        response: new Response(JSON.stringify({ ok: false, error: "تعذر التحقق من الصلاحية.", code: "ENTITLEMENT_CHECK_FAILED" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      };
    }
    if (!has) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({
            ok: false,
            error: "هذا النموذج يتطلب صلاحية غير متوفرة لديك. اشترِها من المتجر.",
            code: "MODEL_ACCESS_REQUIRED",
            model: modelId,
            required: policy.entitlement,
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        ),
      };
    }
  }

  // ---- Anonymous with free model: reserve for tracking (Guest 5/24h) or no reserve ----
  if (!userId) {
    // No authenticated user at all (should not happen with Supabase anon enabled, but fallback)
    return { ok: true, refId: "" };
  }
  if (isAnonymous) {
    // Guest: track via ledger for Guest limit counting (best-effort)
    // Use same reserve but Guest limit already checked; failure here maps to GUEST_RATE_LIMIT
    // ⚠️ `opts?.refId` — لو العملية بتعمل أكتر من طلب، نفس المرجع ⇒ حجز واحد.
    // ⚠️ P0-1: الدالة الحية ترجع success=false بصمت — interpretReserveResult هو الحكم.
    const refId = opts?.refId ?? `ai_req:${serverRequestId()}`;
    const reserveKind = opts?.isVisionOrFile ? "vision" : "text";
    let res: ReserveRpcResult = null;
    try {
      res = await supabase.rpc("reserve_ai_credit", {
        p_user_id: userId,
        p_ref_id: refId,
        p_amount: cost,
        p_kind: reserveKind,
      } as unknown as { p_user_id: string; p_ref_id: string });
      const msg0 = ((res as { error?: { message?: string } | null })?.error as { message?: string } | null)?.message || "";
      if (msg0.includes("p_kind") || (msg0.includes("function") && msg0.includes("reserve_ai_credit"))) {
        res = await supabase.rpc("reserve_ai_credit", {
          p_user_id: userId,
          p_ref_id: refId,
          p_amount: cost,
        });
      }
    } catch (e) {
      res = { error: e };
    }
    const outcome = interpretReserveResult(res, cost);
    if (!outcome.ok) {
      // الزائر: نقص الرصيد وسقف الحجوزات كلاهما يظهر كحد التجربة المجانية (429) — بلا تفاصيل داخلية
      if (outcome.kind === "insufficient" || outcome.kind === "reserve_rate_limited") {
        return {
          ok: false,
          response: new Response(
            JSON.stringify({
              ok: false,
              error: "وصلت للحد الأقصى للتجربة المجانية كزائر (5 طلبات كل 24 ساعة). سجّل حساب مجاني للحصول على حد أكبر!",
              code: "GUEST_RATE_LIMIT",
              retryAfterHours: 24,
              retryAfter: 24 * 3600,
              limit: 5,
            }),
            { status: 429, headers: { "Content-Type": "application/json", "Retry-After": String(24 * 3600) } }
          ),
        };
      }
      console.error("[credit-guard] guest reserve failed:", outcome.message);
      return {
        ok: false,
        response: new Response(JSON.stringify({ ok: false, error: "تعذر حجز الطلب. حاول مرة أخرى.", code: "RESERVE_FAILED" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      };
    }
    if (outcome.duplicate) {
      console.error(
        "[credit-guard] الحجز المكرر اتعامل كـ already_existed — العملية بتستخدم نفس المرجع",
      );
    }
    return { ok: true, refId };
  }

  // ---- Reserve 1 credit atomically for authenticated user ----
  // ⚠️ `opts?.refId` — نفس المرجع عبر طلبات العملية الواحدة ⇒ **حجز واحد**.
  //    `reserve_ai_credit` idempotent على `p_ref_id` (بيرجّع
  //    `already_existed` من غير خصم تاني).
  // ⚠️ P0-1: الدالة الحية ترجع success=false بصمت عند نقص الرصيد وسقف الحجوزات —
  //    interpretReserveResult هو الحكم؛ error=null ليس دليل نجاح.
  const refId = opts?.refId ?? `ai_req:${serverRequestId()}`;
  const reserveKind = opts?.isVisionOrFile ? "vision" : "text";
  let res: ReserveRpcResult = null;
  const agentForMeta = agentId ?? null;
  try {
    // Attempt Phase B extended RPC (p_model, p_agent) — requires migration
    res = await supabase.rpc("reserve_ai_credit", {
      p_user_id: userId,
      p_ref_id: refId,
      p_amount: cost,
      p_kind: reserveKind,
      p_model: modelId,
      p_agent: agentForMeta,
    } as unknown as { p_user_id: string; p_ref_id: string });
    const msgExt = ((res as { error?: { message?: string } | null })?.error as { message?: string } | null)?.message || "";
    const needsFallback = msgExt.includes("p_model") || msgExt.includes("p_agent") || (msgExt.includes("function") && msgExt.includes("reserve_ai_credit"));
    if (needsFallback) {
      res = await supabase.rpc("reserve_ai_credit", {
        p_user_id: userId,
        p_ref_id: refId,
        p_amount: cost,
        p_kind: reserveKind,
      } as unknown as { p_user_id: string; p_ref_id: string });
      const msg0 = ((res as { error?: { message?: string } | null })?.error as { message?: string } | null)?.message || "";
      if (msg0.includes("p_kind") || (msg0.includes("function") && msg0.includes("reserve_ai_credit"))) {
        res = await supabase.rpc("reserve_ai_credit", {
          p_user_id: userId,
          p_ref_id: refId,
          p_amount: cost,
        });
      }
    }
    if (interpretReserveResult(res, cost).ok) {
      try {
        if (agentForMeta || modelId) {
          await supabase.rpc("update_ai_ledger_metadata" as unknown as string, {
            p_user_id: userId,
            p_ref_id: refId,
            p_model: modelId,
            p_agent: agentForMeta,
          } as unknown as Record<string, unknown>);
        }
      } catch {
        // ignore — best-effort
      }
    }
  } catch (e) {
    res = { error: e };
  }
  const outcome = interpretReserveResult(res, cost);
  if (!outcome.ok) {
    if (outcome.kind === "insufficient") {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({ ok: false, error: "رصيد AI Credits لا يكفي. اشترِ حزمة من المتجر.", code: "INSUFFICIENT_CREDITS" }),
          { status: 402, headers: { "Content-Type": "application/json" } }
        ),
      };
    }
    if (outcome.kind === "reserve_rate_limited") {
      // سقف الحجوزات (10/3h) داخل الدالة — 429 بلا تفاصيل داخلية
      return {
        ok: false,
        response: new Response(
          JSON.stringify({
            ok: false,
            error: "وصلت الحد الأقصى لعدد العمليات في الفترة الأخيرة. حاول مرة أخرى بعد قليل.",
            code: "AI_RESERVE_RATE_LIMIT",
            retryAfter: 3 * 3600,
          }),
          { status: 429, headers: { "Content-Type": "application/json", "Retry-After": String(3 * 3600) } }
        ),
      };
    }
    console.error("[credit-guard] reserve failed:", outcome.message);
    return {
      ok: false,
      response: new Response(JSON.stringify({ ok: false, error: "تعذر حجز AI Credit. حاول مرة أخرى.", code: "RESERVE_FAILED" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }
  if (outcome.duplicate) {
    // ⚠️ **الحجز المكرر = الحجز موجود أصلاً** — مش خطأ.
    //
    // `reserve_ai_credit` عند الـ owner بيعمل INSERT مباشر (reason =
    // 'owner_usage') **من غير** ما يتشيك على وجود حجز سابق. ولو فيه
    // فهرس فريد على (user_id, reason, ref_id) ⇒ الطلب التاني بيقع في
    // unique violation.
    //
    // وده بالظبط اللي بصير لما عملية واحدة تعمل **أكتر من طلب** بنفس
    // المرجع (زي «الشرح المكثف» — كل جزء طلب مستقل): الطلب التاني
    // بيقابل الحجز الموجود ⇒ **مش المفروض يتخصم تاني**، بس الـ RPC
    // رمي unique violation.
    //
    // ⇒ نعامله كـ «محجوز قبل كده» ونترك الطلب يعدّي. Credit واحد
    //    للعملية الواحدة — زي ما اتفقنا.
    console.error(
      "[credit-guard] الحجز المكرر اتعامل كـ already_existed — العملية بتستخدم نفس المرجع",
    );
  }
  return { ok: true, refId };
}

export async function refundAiCreditIfNeeded(supabase: SupabaseClient, userId: string | null, refId: string) {
  if (!userId || !refId) return;
  try {
    await supabase.rpc("refund_ai_credit", { p_user_id: userId, p_ref_id: refId });
  } catch (e) {
    console.error("[credit-guard] refund failed", e);
  }
}
