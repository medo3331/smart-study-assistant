/**
 * 💬 Chat Usage Policy — النافذة المنزلقة (5 ساعات / الحد حسب الباقة) + التتبع اليومي
 *
 * قرار المنتج الملزم:
 *   - وصول الشات مصدره **محفظة Credits الموحدة** (reserve_ai_credit) — وليس
 *     الاشتراك ولا كوتة الرسايل القديمة (consume_subscription_quota).
 *   - هذا الحد (نافذة منزلقة 5 ساعات) حد **عُنفة** وليس حصة دفع:
 *     ultra 500 · pro 200 · basic 150 · free 100 رسالة مقبولة داخل النافذة.
 *     (db/181-chat-rolling-tier-limits.sql — التنفيذ الذري داخل consume_chat_message_slot)
 *   - التتبع اليومي تقارير فقط: إعادة اليوم (مفتاح تاريخ UTC) **لا تمس
 *     المحفظة ولا دفتر ai_credit_ledger إطلاقًا**.
 *
 * دورة حياة الرسالة «المقبولة» (accepted):
 *   auth ⇒ حد الانفجار ⇒ entitlement ⇒ consume_chat_message_slot (ذرية) ⇒
 *   reserve_ai_credit (المحفظة) ⇒ تنفيذ المزوّد ⇒ تسوية + bump_chat_daily_usage.
 *   فشل المزوّد ⇒ استرجاع الكريدت (refAiCreditIfNeeded) + refund_chat_message_slot.
 *
 * التزامن:
 *   - الذرية داخل RPC عبر pg_advisory_xact_lock لكل مستخدم (db/chat-message-limits.sql).
 *   - Idempotency عبر مفتاح لكل طلب (X-Request-Id إن وُجد وإلا UUID سيرفر):
 *     نفس المفتاح ⇒ same message_id ⇒ لا شغلة ثانية.
 *
 * fail-closed موثق: تعذر التحقق من النافذة (RPC مفقود/خطأ DB) ⇒ 503
 * CHAT_LIMIT_UNAVAILABLE ولا مزوّد مدفوع — نفس عقد باقي بوابات الاقتصاد.
 *
 * Server-only — لا يُستورد من كود العميل.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { CHAT_WINDOW_LIMITS, CHAT_WINDOW_HOURS } from "@/lib/plans/plan-features";

/** الحد الأقصى لرسايل الشات داخل النافذة المنزلقة — قيمة المجاني/الافتراضي (anti-abuse). */
export const CHAT_ROLLING_LIMIT = CHAT_WINDOW_LIMITS.free;
/** طول النافذة المنزلقة بالساعات — من مصدر الباقات الموحّد. */
export const CHAT_ROLLING_WINDOW_HOURS = CHAT_WINDOW_HOURS;
export const CHAT_ROLLING_WINDOW_SECONDS = CHAT_ROLLING_WINDOW_HOURS * 3600;

/**
 * 💬 الحد حسب الباقة — الأرقام في lib/plans/plan-features (CHAT_WINDOW_LIMITS):
 *   ultra 350 · pro 200 · basic 100 · free 50. أي قيمة غير معروفة ⇒ حد المجاني.
 * التنفيذ الذري الفعلي جوه consume_chat_message_slot (migration 20261230000000)
 * — هنا للعرض والتقارير فقط، ويجب أن يبقى متطابقاً مع الـ SQL.
 */
export function chatRollingLimitForTier(tier: string | null | undefined): number {
  switch (tier) {
    case "ultra":
      return CHAT_WINDOW_LIMITS.ultra;
    case "pro":
    case "premium":
      return CHAT_WINDOW_LIMITS.pro;
    case "basic":
      return CHAT_WINDOW_LIMITS.basic;
    default:
      return CHAT_ROLLING_LIMIT;
  }
}

export type ChatSlotConsumed = {
  allowed: true;
  used: number;
  limit: number;
  remaining: number;
  /** توقيت تفرّغ أقدم شغلة من النافذة (UTC) — يُعرض كعدّاد في الـ UI. */
  resetAt: string | null;
  /** مرجع الشغلة للاسترجاع عند فشل المزوّد. */
  messageId: string;
  /** true إذا كان المفتاح مستهلكًا سابقًا (إعادة محاولة) — لا شغلة ثانية. */
  duplicate: boolean;
  idempotencyKey: string;
};

export type ChatSlotRejected =
  | {
      allowed: false;
      kind: "limit_reached";
      used: number;
      limit: number;
      remaining: 0;
      /** أول وقت تتاح فيه رسالة جديدة — من السيرفر (UTC). */
      resetAt: string | null;
      reasonAr: string;
    }
  | {
      allowed: false;
      kind: "degraded";
      reasonAr: string;
    };

export type ChatSlotResult = ChatSlotConsumed | ChatSlotRejected;

export function serverSlotKey(userId: string): string {
  try {
    const c = crypto as unknown as { randomUUID?: () => string };
    if (typeof crypto !== "undefined" && typeof c.randomUUID === "function") {
      return `chat_slot:${userId}:${c.randomUUID()}`;
    }
  } catch {
    // fall through
  }
  return `chat_slot:${userId}:${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

type SlotRpcRow = {
  allowed?: boolean;
  used?: number;
  limit_count?: number;
  remaining?: number;
  reset_at?: string | null;
  message_id?: string | null;
  already_consumed?: boolean;
};

function isMissingRpcError(msg: string): boolean {
  return (
    (msg.includes("function") &&
      (msg.includes("consume_chat_message_slot") ||
        msg.includes("refund_chat_message_slot") ||
        msg.includes("bump_chat_daily_usage") ||
        msg.includes("get_chat_usage_status"))) ||
    msg.includes("schema cache") ||
    msg.includes("Could not find the function")
  );
}

/**
 * حجز شغلة رسالة ذريًا (فحص النافذة + الإدراج في معاملة واحدة).
 * يُستدعى بعد فلاتر الـ entitlement وقبل reserve_ai_credit.
 */
export async function consumeChatMessageSlot(
  supabase: SupabaseClient,
  userId: string,
  opts?: { idempotencyKey?: string | null }
): Promise<ChatSlotResult> {
  const idempotencyKey = opts?.idempotencyKey || serverSlotKey(userId);
  let res: { data?: unknown; error?: { message?: string } | null } | null = null;
  try {
    res = await supabase.rpc("consume_chat_message_slot", {
      p_user_id: userId,
      p_idempotency_key: idempotencyKey,
    } as unknown as Record<string, unknown>);
  } catch (e) {
    res = { error: { message: (e as { message?: string })?.message || String(e) } };
  }

  const errMsg = res?.error?.message || "";
  if (errMsg) {
    console.error(
      JSON.stringify({
        event: "chat_slot_check_failed",
        severity: "high",
        user_id: userId,
        error: errMsg,
        policy: "fail-closed — provider call blocked",
        timestamp: new Date().toISOString(),
      })
    );
    return {
      allowed: false,
      kind: "degraded",
      reasonAr: "تعذر التحقق من حد الرسائل المؤقت. حاول بعد قليل.",
    };
  }

  const raw = res?.data;
  const row: SlotRpcRow | null = Array.isArray(raw)
    ? ((raw[0] as SlotRpcRow | undefined) ?? null)
    : ((raw as SlotRpcRow | null) ?? null);

  if (!row || typeof row.allowed !== "boolean") {
    // استجابة غير متوقعة ⇒ من غير إثبات لا نمرر الطلب (fail-closed).
    console.error("[chat-usage] consume_chat_message_slot: unexpected response shape");
    return {
      allowed: false,
      kind: "degraded",
      reasonAr: "تعذر التحقق من حد الرسائل المؤقت. حاول بعد قليل.",
    };
  }

  const used = Number(row.used ?? 0);
  const limit = Number(row.limit_count ?? CHAT_ROLLING_LIMIT);
  const resetAt = row.reset_at ?? null;

  if (!row.allowed) {
    return {
      allowed: false,
      kind: "limit_reached",
      used,
      limit,
      remaining: 0,
      resetAt,
      reasonAr: `وصلت الحد المؤقت للرسايل (${limit} رسالة كل 5 ساعات). ده حد استخدام مؤقت مش حصة دفع — رصيدك من الكريدتس مفيش عليه تغيير. تقدر تبعت تاني بعد ما النافذة تفضى، أو ترقّي باقتك لحد أعلى.`,
    };
  }

  return {
    allowed: true,
    used,
    limit,
    remaining: Number(row.remaining ?? Math.max(limit - used, 0)),
    resetAt,
    messageId: String(row.message_id ?? ""),
    duplicate: Boolean(row.already_consumed),
    idempotencyKey,
  };
}

/**
 * استرجاع شغلة الرسالة عند فشل المزوّد (idempotent — الاستدعاء المكرر آمن).
 * best-effort: فشل الاسترجاع يُسجَّل ولا يكسر الرد.
 */
export async function refundChatMessageSlot(
  supabase: SupabaseClient,
  userId: string,
  messageId: string | null | undefined
): Promise<void> {
  if (!userId || !messageId) return;
  try {
    const { error } = await supabase.rpc("refund_chat_message_slot", {
      p_user_id: userId,
      p_message_id: messageId,
    } as unknown as Record<string, unknown>);
    if (error) console.warn("[chat-usage] slot refund failed:", error.message);
  } catch (e) {
    console.warn("[chat-usage] slot refund exception:", (e as { message?: string })?.message || String(e));
  }
}

export type ChatDailyUsageBump = {
  model: string;
  creditsConsumed: number;
  creditsRefunded?: number;
  providerCostUsd?: number | null;
  providerCostKnown?: boolean;
  inputTokens?: number;
  outputTokens?: number;
};

/**
 * تجميع يومي بعد التسوية — تقارير فقط. الافتقار إلى الجدول (migration
 * لم تُطبَّق) لا يكسر الطلب (best-effort)، لكن لا يعدّل المحفظة أبدًا.
 */
export async function bumpChatDailyUsage(
  supabase: SupabaseClient,
  userId: string,
  bump: ChatDailyUsageBump
): Promise<void> {
  if (!userId) return;
  try {
    const { error } = await supabase.rpc("bump_chat_daily_usage", {
      p_user_id: userId,
      p_model: bump.model,
      p_credits_consumed: bump.creditsConsumed,
      p_credits_refunded: bump.creditsRefunded ?? 0,
      p_provider_cost_usd: bump.providerCostUsd ?? null,
      p_provider_cost_known: bump.providerCostKnown ?? false,
      p_input_tokens: Math.max(0, Math.floor(bump.inputTokens ?? 0)),
      p_output_tokens: Math.max(0, Math.floor(bump.outputTokens ?? 0)),
    } as unknown as Record<string, unknown>);
    if (error && !isMissingRpcError(error.message)) {
      console.warn("[chat-usage] daily bump failed:", error.message);
    }
  } catch (e) {
    const msg = (e as { message?: string })?.message || String(e);
    if (!isMissingRpcError(msg)) console.warn("[chat-usage] daily bump exception:", msg);
  }
}

export type ChatUsageStatus = {
  rolling: {
    limit: number;
    windowHours: number;
    used: number;
    remaining: number;
    resetAt: string | null;
  };
  daily: {
    day: string | null;
    messages: number;
    creditsConsumed: number;
    creditsRefunded: number;
    providerCostUsd: number | null;
    providerCostKnown: boolean;
    inputTokens: number;
    outputTokens: number;
    byModel: Record<string, unknown>;
    /** منتصف الليل UTC التالي — حدّ إعادة التقارير اليومية. */
    resetAt: string | null;
  };
};

function emptyStatus(): ChatUsageStatus {
  return {
    rolling: {
      limit: CHAT_ROLLING_LIMIT,
      windowHours: CHAT_ROLLING_WINDOW_HOURS,
      used: 0,
      remaining: CHAT_ROLLING_LIMIT,
      resetAt: null,
    },
    daily: {
      day: null,
      messages: 0,
      creditsConsumed: 0,
      creditsRefunded: 0,
      providerCostUsd: null,
      providerCostKnown: false,
      inputTokens: 0,
      outputTokens: 0,
      byModel: {},
      resetAt: null,
    },
  };
}

/**
 * حالة الاستخدام للـ UI (العدّادات والعدّاد التنازلي) — من السيرفر فقط.
 * fallback: لو الـ RPC التجميعة مش موجودة نقرأ الجداول مباشرة (نفس الأرقام).
 */
export async function getChatUsageStatus(
  supabase: SupabaseClient,
  userId: string
): Promise<ChatUsageStatus> {
  try {
    const { data, error } = await supabase.rpc("get_chat_usage_status", {
      p_user_id: userId,
    } as unknown as Record<string, unknown>);
    if (!error && data && typeof data === "object") {
      const d = data as {
        rolling?: Partial<ChatUsageStatus["rolling"]>;
        daily?: Partial<ChatUsageStatus["daily"]>;
      };
      const base = emptyStatus();
      return {
        rolling: { ...base.rolling, ...(d.rolling ?? {}) },
        daily: { ...base.daily, ...(d.daily ?? {}) },
      };
    }
    if (error && !isMissingRpcError(error.message)) {
      console.warn("[chat-usage] status rpc failed:", error.message);
    }
  } catch (e) {
    console.warn("[chat-usage] status rpc exception:", (e as { message?: string })?.message || String(e));
  }

  // ── Fallback: قراءة مباشرة من الجداول (نفس حدود الدالة) ──
  const status = emptyStatus();
  try {
    const since = new Date(Date.now() - CHAT_ROLLING_WINDOW_SECONDS * 1000).toISOString();
    const { data: events } = await supabase
      .from("chat_message_events")
      .select("created_at")
      .eq("user_id", userId)
      .gt("created_at", since)
      .order("created_at", { ascending: true })
      .limit(CHAT_ROLLING_LIMIT + 1);
    const rows = (events ?? []) as Array<{ created_at: string }>;
    status.rolling.used = rows.length;
    status.rolling.remaining = Math.max(CHAT_ROLLING_LIMIT - rows.length, 0);
    status.rolling.resetAt = rows.length
      ? new Date(new Date(rows[0].created_at).getTime() + CHAT_ROLLING_WINDOW_SECONDS * 1000).toISOString()
      : null;
  } catch {
    // جدول الأحداث غير موجود بعد (migration محلي) — الحالة الافتراضية صفر.
  }
  try {
    const day = new Date().toISOString().slice(0, 10);
    const { data: dailyRow } = await supabase
      .from("chat_usage_daily")
      .select("day, messages, credits_consumed, credits_refunded, provider_cost_usd, provider_cost_known, input_tokens, output_tokens, by_model")
      .eq("user_id", userId)
      .eq("day", day)
      .maybeSingle();
    if (dailyRow) {
      const r = dailyRow as Record<string, unknown>;
      status.daily = {
        day: String(r.day ?? day),
        messages: Number(r.messages ?? 0),
        creditsConsumed: Number(r.credits_consumed ?? 0),
        creditsRefunded: Number(r.credits_refunded ?? 0),
        providerCostUsd: r.provider_cost_usd === null || r.provider_cost_usd === undefined ? null : Number(r.provider_cost_usd),
        providerCostKnown: Boolean(r.provider_cost_known),
        inputTokens: Number(r.input_tokens ?? 0),
        outputTokens: Number(r.output_tokens ?? 0),
        byModel: (r.by_model as Record<string, unknown>) ?? {},
        resetAt: new Date(`${day}T00:00:00.000Z`).getTime() + 24 * 3600 * 1000 >= Date.now()
          ? new Date(new Date(`${day}T00:00:00.000Z`).getTime() + 24 * 3600 * 1000).toISOString()
          : null,
      };
    } else {
      status.daily.day = day;
      status.daily.resetAt = new Date(new Date(`${day}T00:00:00.000Z`).getTime() + 24 * 3600 * 1000).toISOString();
    }
  } catch {
    // جدول التتبع اليومي غير موجود بعد — تقارير صفرية.
  }
  return status;
}
