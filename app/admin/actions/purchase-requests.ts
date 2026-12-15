"use server";

/**
 * إجراءات الأدمن على طلبات الشراء (/admin/purchase-requests):
 *   - موافقة: credits → grant_credits (service-only)، plan → admin_activate_subscription.
 *   - رفض: status=rejected + admin_note.
 * كل محاولة تُسجَّل في admin_audit_log، والتحديث على الطلب ذرّي بشرط الحالة
 * (استحالة موافقة مزدوجة لو اتنين أدمن ضغطوا في نفس اللحظة).
 */

import { createServiceClient } from "@/lib/supabase/admin";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { requireAdminActor } from "@/lib/admin/action-guard";
import { getTicketMessages } from "@/lib/admin/purchase-requests";
import { appendTicketAdminReply, notifyUser } from "@/lib/store/purchase-requests";
import { isUuid } from "@/lib/credits/grants";
import { pgQuery } from "@/lib/admin/pg";
import { periodFromDurationDays, stampSubscriptionPeriod } from "@/lib/admin/subscription-period";

/** مكافأة الإحالة — أول شحن كريدت معتمد للمُحال (بالكريدت الموحد، source=bonus). */
const REFERRAL_BONUS_CREDITS = 10;

/** عدّاد استهلاك الكوبون — زيادة ذرّية محمية بالسقف. */
async function bumpCouponUsage(code: string | null): Promise<void> {
  if (!code) return;
  try {
    await pgQuery(
      `UPDATE public.coupons SET times_used = times_used + 1
       WHERE code = $1 AND (max_redemptions IS NULL OR times_used < max_redemptions)`,
      [code],
    );
  } catch {
    /* العدّاد غير حرج — لا يفشل الموافقة */
  }
}

/** قراءة محادثة الدعم المرتبطة بطلب (للعرض في لوحة المراجعة). */
export async function fetchPurchaseTicketMessages(requestId: string) {
  await requireAdminActor("subscriptions.manage");
  return getTicketMessages(requestId);
}

export interface PurchaseRequestActionResult {
  ok: boolean;
  message: string;
  error?: string | null;
}

const MAX_NOTE = 500;

async function loadRequest(requestId: string) {
  const db = createServiceClient();
  const { data, error } = await db
    .from("purchase_requests")
    .select("id, user_id, kind, credits, coins, plan_key, plan_duration_days, amount, currency, status, ticket_id, bundle_id, coupon_code")
    .eq("id", requestId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as {
    id: string; user_id: string; kind: "credits" | "plan" | "coins" | "bundle";
    credits: number | null; coins: number | null; plan_key: string | null; plan_duration_days: number | null;
    amount: number | null; currency: string; status: string; ticket_id: string | null;
    bundle_id: string | null; coupon_code: string | null;
  } | null;
}

/** تحديث ذرّي: ينجح مرة واحدة فقط من حالة نشطة (بانتظار الدفع أو دفع مؤكد) —
 *  الأدمن يقدر يقبّل/يرفض قبل ما المستخدم يؤكد الدفع لو الدفع حصل يدويًا. */
const ACTIVE_STATUSES = ["payment_submitted", "awaiting_payment"] as const;

async function transitionStatus(
  requestId: string,
  to: "approved" | "rejected",
  reviewedBy: string,
  adminNote: string | null
): Promise<boolean> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("purchase_requests")
    .update({ status: to, reviewed_by: reviewedBy, reviewed_at: new Date().toISOString(), admin_note: adminNote })
    .eq("id", requestId)
    .in("status", [...ACTIVE_STATUSES])
    .select("id")
    .maybeSingle();
  return !error && !!data;
}

export async function approvePurchaseRequest(requestId: string, adminNote?: string): Promise<PurchaseRequestActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح", error: "authorization_denied" };
  }
  const adminUserId = actor.userId!;
  const db = createServiceClient();
  const note = (adminNote ?? "").trim().slice(0, MAX_NOTE);

  if (!isUuid(requestId)) {
    return { ok: false, message: "معرّف الطلب غير صالح.", error: "invalid_request_id" };
  }

  const request = await loadRequest(requestId).catch(() => null);
  if (!request) {
    return { ok: false, message: "الطلب غير موجود.", error: "not_found" };
  }
  if (!(ACTIVE_STATUSES as readonly string[]).includes(request.status)) {
    return { ok: false, message: "الطلب اتراجع أو اتلغى بالفعل — حدّث القائمة.", error: "status_invalid" };
  }

  let resultMessage = "";

  if (request.kind === "credits") {
    const credits = Number(request.credits);
    if (!Number.isInteger(credits) || credits <= 0) {
      return { ok: false, message: "بيانات الكريدت في الطلب غير صالحة.", error: "invalid_credits" };
    }
    // ⚠️ تمرير تاريخ انتهاء صريح (90 يومًا) — مينفعش نعتمد على default الدالة:
    // نسخ قديمة من grant_credits في القاعدة بتحقن p_expires_at كما هو
    // فبتيكسر قيد NOT NULL على credit_grants.expires_at (خطأ موثق 25ط).
    const defaultExpiry = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const { error: grantError } = await db.rpc("grant_credits", {
      p_user_id: request.user_id,
      p_amount: credits,
      p_expires_at: defaultExpiry,
      p_source: "bonus",
      p_notes: `شراء كريدت — طلب ${request.id.slice(0, 8)}`,
    });
    if (grantError) {
      await recordAuditLog({
        actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
        details: { request_id: requestId, reason: grantError.message }, result: "FAIL",
      });
      return { ok: false, message: `فشل منح الكريدت: ${grantError.message}`, error: "grant_failed" };
    }
    resultMessage = `تمت الموافقة وإضافة ${credits} كريدت للمستخدم.`;
    // 💳 مكافأة الإحالة: أول شحن كريدت معتمد للمُحال ⇒ الداعي ياخد bonus
    //    (claim عبر update شرطي status='signed_up' — idempotent حتى مع تزامن).
    const { data: referral } = await db
      .from("referrals")
      .select("id, referrer_id")
      .eq("referee_id", request.user_id)
      .eq("status", "signed_up")
      .maybeSingle();
    if (referral?.id && referral.referrer_id) {
      const { data: claimed } = await db
        .from("referrals")
        .update({ status: "rewarded" })
        .eq("id", referral.id)
        .eq("status", "signed_up")
        .select("id");
      if (claimed && claimed.length > 0) {
        const { error: refGrantError } = await db.rpc("grant_credits", {
          p_user_id: referral.referrer_id,
          p_amount: REFERRAL_BONUS_CREDITS,
          p_expires_at: defaultExpiry,
          p_source: "bonus",
          p_notes: `مكافأة إحالة — أول شحن للمُحال (طلب ${request.id.slice(0, 8)})`,
        });
        if (!refGrantError) {
          await notifyUser(
            referral.referrer_id,
            "مكافأة إحالة 🎁",
            `واحد سجّل من خلالك وشحن أول كريدت — خدت ${REFERRAL_BONUS_CREDITS} كريدت هدية.`,
          );
          await recordAuditLog({
            actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "referral_reward", resource_id: referral.id,
            details: { referrer_id: referral.referrer_id, referee_id: request.user_id, amount: REFERRAL_BONUS_CREDITS }, result: "PASS",
          });
        }
      }
    }
  } else if (request.kind === "bundle") {
    const bundleId = request.bundle_id ?? "";
    if (!isUuid(bundleId)) {
      return { ok: false, message: "بيانات الحزمة المجمعة في الطلب غير صالحة.", error: "invalid_bundle" };
    }
    const { data: bundleRow, error: bundleError } = await db
      .from("bundles")
      .select("id, title_ar, plan_key, period, bonus_credits, is_active")
      .eq("id", bundleId)
      .maybeSingle();
    if (bundleError || !bundleRow || bundleRow.is_active !== true) {
      return { ok: false, message: "الحزمة المجمعة غير موجودة أو غير مفعّلة.", error: "bundle_not_found" };
    }
    const b = bundleRow as { title_ar: string; plan_key: string; period: string; bonus_credits: number };
    const durationDays = b.period === "monthly" ? 30 : 7;
    const { data: codeRow } = await db
      .from("user_codes")
      .select("code")
      .eq("user_id", request.user_id)
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { data: activationRows, error: activationError } = await db.rpc("admin_activate_subscription", {
      p_user_id: request.user_id,
      p_user_code: codeRow?.code ?? null,
      p_plan_key: b.plan_key,
      p_duration_days: durationDays,
      p_activated_by: adminUserId,
      p_note: `حزمة مجمعة «${b.title_ar}» — طلب ${request.id.slice(0, 8)}`,
    });
    const activation = Array.isArray(activationRows) ? activationRows[0] : activationRows;
    if (activationError || !activation?.activation_id) {
      await recordAuditLog({
        actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
        details: { request_id: requestId, reason: activationError?.message ?? "no activation" }, result: "FAIL",
      });
      return { ok: false, message: `فشل تفعيل الحزمة المجمعة: ${activationError?.message ?? "لا نتيجة"}`, error: "activation_failed" };
    }
    await stampSubscriptionPeriod(db, request.user_id, activation.activation_id, durationDays);
    if (Number(b.bonus_credits) > 0) {
      const bonusExpiry = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
      const { error: bonusError } = await db.rpc("grant_credits", {
        p_user_id: request.user_id,
        p_amount: Number(b.bonus_credits),
        p_expires_at: bonusExpiry,
        p_source: "bonus",
        p_notes: `كريدت هدية من الحزمة «${b.title_ar}» — طلب ${request.id.slice(0, 8)}`,
      });
      if (bonusError) {
        // الاشتراك اتفعّل — فشل الهدية مايلغي الطلب، بس يظهر للمراجعة
        await recordAuditLog({
          actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
          details: { request_id: requestId, reason: `bonus grant failed: ${bonusError.message}` }, result: "FAIL",
        });
      }
    }
    resultMessage = `تمت الموافقة وتفعيل الحزمة «${b.title_ar}» (اشتراك ${b.plan_key} + ${b.bonus_credits} كريدت).`;
  } else if (request.kind === "plan") {
    const planKey = request.plan_key ?? "";
    const durationDays = Number(request.plan_duration_days ?? 7);
    if (!["basic", "pro", "ultra"].includes(planKey) || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365) {
      return { ok: false, message: "بيانات الباقة في الطلب غير صالحة.", error: "invalid_plan" };
    }
    const { data: codeRow } = await db
      .from("user_codes")
      .select("code")
      .eq("user_id", request.user_id)
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { data: activationRows, error: activationError } = await db.rpc("admin_activate_subscription", {
      p_user_id: request.user_id,
      p_user_code: codeRow?.code ?? null,
      p_plan_key: planKey,
      p_duration_days: durationDays,
      p_activated_by: adminUserId,
      p_note: note || `اشتراك مدفوع — طلب ${request.id.slice(0, 8)}`,
    });
    const activation = Array.isArray(activationRows) ? activationRows[0] : activationRows;
    if (activationError || !activation?.activation_id) {
      await recordAuditLog({
        actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
        details: { request_id: requestId, reason: activationError?.message ?? "no activation" }, result: "FAIL",
      });
      return { ok: false, message: `فشل تفعيل الاشتراك: ${activationError?.message ?? "لا نتيجة"}`, error: "activation_failed" };
    }
    resultMessage = `تمت الموافقة وتفعيل اشتراك ${planKey} لمدة ${durationDays} يوم.`;
    // ختم الفترة (weekly/monthly) في metadata الاشتراك — منح الكريدت الدورية تقرأه.
    const periodStamped = await stampSubscriptionPeriod(db, request.user_id, activation.activation_id, durationDays);
    await recordAuditLog({
      actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "subscription_period", resource_id: activation.activation_id,
      details: { user_id: request.user_id, duration_days: durationDays, period: periodFromDurationDays(durationDays), stamped: periodStamped }, result: periodStamped ? "PASS" : "FAIL",
    });
  } else if (request.kind === "coins") {
    // D-M-09: شحن كوينز بعد التحقق من إثبات الدفع — عبر المسار المركزي فقط.
    const coins = Number(request.coins);
    if (!Number.isInteger(coins) || coins <= 0) {
      return { ok: false, message: "بيانات الكوينز في الطلب غير صالحة.", error: "invalid_coins" };
    }
    const { data: awarded, error: grantError } = await db.rpc("add_coins_grant", {
      p_user_id: request.user_id,
      p_source: "purchase",
      p_source_class: "purchase",
      p_ref_id: `pr:${request.id}`,
      p_amount: coins,
      p_metadata: { request_id: request.id, amount: request.amount, currency: request.currency },
    });
    if (grantError) {
      await recordAuditLog({
        actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
        details: { request_id: requestId, reason: grantError.message }, result: "FAIL",
      });
      return { ok: false, message: `فشل شحن الكوينز: ${grantError.message}`, error: "grant_failed" };
    }
    if (!awarded || Number(awarded) !== coins) {
      // awarded=0 يعني رفض داخلي (مصدر مقفول/سقف) — نسيب الطلب في حالته للمراجعة.
      await recordAuditLog({
        actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
        details: { request_id: requestId, reason: "add_coins_grant returned 0", expected: coins, awarded: awarded ?? 0 }, result: "FAIL",
      });
      return { ok: false, message: "لم يتم شحن الكوينز (المصدر مقفول أو تجاوز سقف) — راجع إعدادات الاقتصاد.", error: "grant_rejected" };
    }
    resultMessage = `تمت الموافقة وإضافة ${coins} كوين للمستخدم.`;
  } else {
    return { ok: false, message: "نوع الطلب غير معروف.", error: "kind_invalid" };
  }

  const transitioned = await transitionStatus(requestId, "approved", adminUserId, note || null);
  if (!transitioned) {
    return { ok: false, message: "الطلب تغيّر للتو (مراجعة أخرى أو إلغاء) — حدّث القائمة.", error: "race_condition" };
  }

  // الكوبون اتستخدم فعليًا — عدّاد الاستهلاك (ذرّي، محمي بالسقف)
  await bumpCouponUsage(request.coupon_code ?? null);

  const isPlan = request.kind === "plan" || request.kind === "bundle";
  const isCoins = request.kind === "coins";
  await notifyUser(
    request.user_id,
    isPlan ? "تم قبول اشتراكك ✅" : isCoins ? "تم شحن الكوينز ✅" : "تم شحن الكريدت ✅",
    isPlan
      ? `تمت الموافقة على اشتراك ${planLabel(request.plan_key)} وتفعيله.${note ? ` ملاحظة الإدارة: ${note}` : ""}`
      : isCoins
        ? `تمت الموافقة على طلبك وإضافة ${request.coins} كوين لرصيدك.${note ? ` ملاحظة الإدارة: ${note}` : ""}`
        : `تمت الموافقة على طلبك وإضافة ${request.credits} كريدت لرصيدك.${note ? ` ملاحظة الإدارة: ${note}` : ""}`
  );
  await appendTicketAdminReply(
    request.ticket_id,
    adminUserId,
    isPlan
      ? `✅ تم قبول طلب الاشتراك وتفعيل باقة ${planLabel(request.plan_key)} لمدة ${request.plan_duration_days ?? 7} يوم.${note ? `\nملاحظة الإدارة: ${note}` : ""}`
      : isCoins
        ? `✅ تم قبول طلب شراء الكوينز وشحن ${request.coins} كوين لرصيدك.${note ? `\nملاحظة الإدارة: ${note}` : ""}`
        : `✅ تم قبول طلب شراء الكريدت وشحن ${request.credits} كريدت لرصيدك.${note ? `\nملاحظة الإدارة: ${note}` : ""}`,
    true
  );
  await recordAuditLog({
    actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
    details: { request_id: requestId, kind: request.kind, user_id: request.user_id, amount: request.amount, note }, result: "PASS",
  });

  return { ok: true, message: resultMessage };
}

export async function rejectPurchaseRequest(requestId: string, adminNote?: string): Promise<PurchaseRequestActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح", error: "authorization_denied" };
  }
  const adminUserId = actor.userId!;
  const note = (adminNote ?? "").trim().slice(0, MAX_NOTE);

  if (!isUuid(requestId)) {
    return { ok: false, message: "معرّف الطلب غير صالح.", error: "invalid_request_id" };
  }

  const request = await loadRequest(requestId).catch(() => null);
  if (!request) {
    return { ok: false, message: "الطلب غير موجود.", error: "not_found" };
  }
  if (!(ACTIVE_STATUSES as readonly string[]).includes(request.status)) {
    return { ok: false, message: "الطلب اتراجع أو اتلغى بالفعل — حدّث القائمة.", error: "status_invalid" };
  }

  const transitioned = await transitionStatus(requestId, "rejected", adminUserId, note || null);
  if (!transitioned) {
    return { ok: false, message: "الطلب تغيّر للتو — حدّث القائمة.", error: "race_condition" };
  }

  await notifyUser(
    request.user_id,
    request.kind === "plan"
      ? "لم يتم قبول طلب الاشتراك ❌"
      : request.kind === "coins"
        ? "لم يتم قبول طلب شراء الكوينز ❌"
        : "لم يتم قبول طلب شراء الكريدت ❌",
    `بعد مراجعة إثبات الدفع، لم يتم قبول الطلب.${note ? ` السبب: ${note}` : " تواصل مع الدعم للاستفسار."}`
  );
  await appendTicketAdminReply(
    request.ticket_id,
    adminUserId,
    `❌ لم يتم قبول طلب الاشتراك بعد مراجعة إثبات الدفع.${note ? `\nالسبب: ${note}` : ""}`,
    true
  );
  await recordAuditLog({
    actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage", resource_type: "purchase_request", resource_id: requestId,
    details: { request_id: requestId, kind: request.kind, user_id: request.user_id, note }, result: "PASS",
  });

  return { ok: true, message: "تم رفض الطلب وإشعار المستخدم." };
}

export interface PurchaseRequestUpdateInput {
  requestId: string;
  planKey?: string;
  durationDays?: number;
  amount?: number;
  adminNote?: string;
}

/**
 * تعديل الطلب من الأدمن قبل المراجعة النهائية: الباقة / المدة / المبلغ / ملاحظة.
 * مسموح فقط قبل القرار (awaiting_payment أو payment_submitted) ولكل تعديل سجل audit.
 */
export async function updatePurchaseRequestAdmin(input: PurchaseRequestUpdateInput): Promise<PurchaseRequestActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح", error: "authorization_denied" };
  }
  const adminUserId = actor.userId!;
  const db = createServiceClient();

  if (!isUuid(input.requestId)) {
    return { ok: false, message: "معرّف الطلب غير صالح.", error: "invalid_request_id" };
  }
  const request = await loadRequest(input.requestId).catch(() => null);
  if (!request) {
    return { ok: false, message: "الطلب غير موجود.", error: "not_found" };
  }
  if (request.status !== "awaiting_payment" && request.status !== "payment_submitted") {
    return { ok: false, message: "لا يمكن تعديل الطلب بعد صدور القرار.", error: "status_invalid" };
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.planKey !== undefined) {
    const planKey = input.planKey.trim().toLowerCase();
    if (!["basic", "pro", "ultra"].includes(planKey)) {
      return { ok: false, message: "الباقة يجب أن تكون basic أو pro أو ultra.", error: "invalid_plan" };
    }
    updates.plan_key = planKey;
  }
  if (input.durationDays !== undefined) {
    if (!Number.isInteger(input.durationDays) || input.durationDays < 1 || input.durationDays > 365) {
      return { ok: false, message: "المدة يجب أن تكون من 1 إلى 365 يوم.", error: "invalid_duration" };
    }
    updates.plan_duration_days = input.durationDays;
  }
  if (input.amount !== undefined) {
    if (!Number.isFinite(input.amount) || input.amount < 0) {
      return { ok: false, message: "المبلغ غير صالح.", error: "invalid_amount" };
    }
    updates.amount = input.amount;
  }
  if (input.adminNote !== undefined) {
    updates.admin_note = input.adminNote.trim().slice(0, MAX_NOTE) || null;
  }

  const { error: updateError } = await db
    .from("purchase_requests")
    .update(updates)
    .eq("id", input.requestId)
    .in("status", ["awaiting_payment", "payment_submitted"]);
  if (updateError) {
    return { ok: false, message: `فشل التعديل: ${updateError.message}`, error: "update_failed" };
  }

  await recordAuditLog({
    actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage",
    resource_type: "purchase_request", resource_id: input.requestId,
    details: { request_id: input.requestId, action: "admin_edit", changes: updates }, result: "PASS",
  });

  return { ok: true, message: "تم حفظ التعديلات على الطلب." };
}

/** رد الإدارة في محادثة الدعم المرتبطة بطلب اشتراك (تظهر للمستخدم في /inbox). */
export async function replyToPurchaseTicket(requestId: string, message: string): Promise<PurchaseRequestActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح", error: "authorization_denied" };
  }
  const adminUserId = actor.userId!;
  const text = (message ?? "").trim().slice(0, 5000);
  if (!text) {
    return { ok: false, message: "اكتب نص الرد أولًا.", error: "empty_message" };
  }
  if (!isUuid(requestId)) {
    return { ok: false, message: "معرّف الطلب غير صالح.", error: "invalid_request_id" };
  }
  const request = await loadRequest(requestId).catch(() => null);
  if (!request?.ticket_id) {
    return { ok: false, message: "الطلب غير مرتبط بمحادثة دعم.", error: "no_ticket" };
  }
  await appendTicketAdminReply(request.ticket_id, adminUserId, text, false);
  await recordAuditLog({
    actor: adminUserId, actor_email: actor.userEmail ?? null, action: "subscriptions.manage",
    resource_type: "purchase_request", resource_id: requestId,
    details: { request_id: requestId, action: "ticket_reply" }, result: "PASS",
  });
  return { ok: true, message: "تم إرسال الرد في المحادثة." };
}

function planLabel(planKey: string | null): string {
  if (planKey === "basic") return "الأساسية";
  if (planKey === "pro") return "احترافي";
  if (planKey === "ultra") return "ألتميت";
  return planKey ?? "";
}
