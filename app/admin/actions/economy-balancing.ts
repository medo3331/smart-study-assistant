"use server";

/**
 * 🎛️ إجراءات Economy Balancing (D-M-06) — تعديل المكافآت والأسعار من
 * اللوحة بدون كود. كل إجراء:
 *   - requireAdminActor("rewards.manage") = Owner فقط.
 *   - تحقق مدخلات صارم (الأرقام تُرسل للقاعدة كأرقام — لا نص).
 *   - recordAuditLog بعد كل تغيير (PASS/FAIL).
 */

import { revalidatePath } from "next/cache";
import { createServiceClient } from "@/lib/supabase/admin";
import { requireAdminActor } from "@/lib/admin/action-guard";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { pgQuery } from "@/lib/admin/pg";
import { isUuid } from "@/lib/credits/grants";

export interface BalancingActionResult {
  ok: boolean;
  message: string;
}

const MAX_AMOUNT = 10000; // نفس حد add_coins_grant
const MAX_CAP = 1000;
const MAX_RATE = 1000;

function isPositiveInt(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) > 0;
}

/** تعديل قاعدة مصدر مكافأة (المبلغ/السقف/التفعيل). */
export async function updateCoinSourceRule(input: {
  id: string;
  amount?: number;
  dailyCap?: number | null;
  isLive?: boolean;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  const id = (input.id ?? "").trim();
  if (!/^[a-z0-9_]{2,40}$/.test(id)) return { ok: false, message: "معرّف المصدر غير صالح." };

  const sets: string[] = [];
  const params: unknown[] = [];
  if (input.amount !== undefined) {
    if (!isPositiveInt(input.amount) || input.amount > MAX_AMOUNT) {
      return { ok: false, message: `المبلغ لازم رقم من 1 إلى ${MAX_AMOUNT}.` };
    }
    params.push(input.amount);
    sets.push(`amount = $${params.length}`);
  }
  if (input.dailyCap !== undefined) {
    if (input.dailyCap !== null && (!Number.isInteger(input.dailyCap) || input.dailyCap < 0 || input.dailyCap > MAX_CAP)) {
      return { ok: false, message: `السقف لازم رقم من 0 إلى ${MAX_CAP} أو فاضي (بدون سقف).` };
    }
    params.push(input.dailyCap);
    sets.push(`daily_cap = $${params.length}`);
  }
  if (input.isLive !== undefined) {
    params.push(input.isLive);
    sets.push(`is_live = $${params.length}`);
  }
  if (sets.length === 0) return { ok: false, message: "مفيش تغييرات." };

  params.push(id);
  try {
    const r = await pgQuery(`UPDATE coin_source_rules SET ${sets.join(", ")} WHERE id = $${params.length} RETURNING id`, params);
    if (r.length === 0) return { ok: false, message: "المصدر غير موجود." };
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "coin_source_rule", resource_id: id,
      details: { changes: { amount: input.amount, daily_cap: input.dailyCap, is_live: input.isLive } }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: `تم تحديث قاعدة «${id}».` };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "coin_source_rule", resource_id: id,
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل التحديث — راجع سجل العمليات." };
  }
}

/** تعديل إعدادات التبديل (الأسعار/السقوف/التفعيل). */
export async function updateExchangeSettings(input: {
  coinsToCreditsEnabled?: boolean;
  creditsToCoinsEnabled?: boolean;
  rateCoinsPerCredit?: number;
  rateCoinsPerCreditOut?: number;
  dailyCapCoins?: number;
  dailyCapCredits?: number;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  // نقرا الحالي ونركّب الصف الجديد كامل — عشان قيد rate_out < rate_in
  // يتحقق على القيم النهائية مش على كل حقل لوحده.
  const current = await pgQuery<{
    coins_to_credits_enabled: boolean;
    credits_to_coins_enabled: boolean;
    rate_coins_per_credit: number;
    rate_coins_per_credit_out: number;
    daily_cap_coins: number;
    daily_cap_credits: number;
  }>("SELECT * FROM economy_exchange_settings WHERE id = 1");
  if (current.length === 0) return { ok: false, message: "إعدادات التبديل غير موجودة." };
  const next = { ...current[0] };
  if (input.coinsToCreditsEnabled !== undefined) next.coins_to_credits_enabled = input.coinsToCreditsEnabled;
  if (input.creditsToCoinsEnabled !== undefined) next.credits_to_coins_enabled = input.creditsToCoinsEnabled;
  if (input.rateCoinsPerCredit !== undefined) {
    if (!isPositiveInt(input.rateCoinsPerCredit) || input.rateCoinsPerCredit > MAX_RATE) return { ok: false, message: "سعر الشراء غير صالح." };
    next.rate_coins_per_credit = input.rateCoinsPerCredit;
  }
  if (input.rateCoinsPerCreditOut !== undefined) {
    if (!isPositiveInt(input.rateCoinsPerCreditOut) || input.rateCoinsPerCreditOut > MAX_RATE) return { ok: false, message: "سعر البيع غير صالح." };
    next.rate_coins_per_credit_out = input.rateCoinsPerCreditOut;
  }
  if (next.rate_coins_per_credit_out >= next.rate_coins_per_credit) {
    return { ok: false, message: "سعر البيع لازم يكون أقل من سعر الشراء (منع الـ arbitrage)." };
  }
  if (input.dailyCapCoins !== undefined) {
    if (!Number.isInteger(input.dailyCapCoins) || input.dailyCapCoins < 0 || input.dailyCapCoins > 100000) return { ok: false, message: "سقف الكوينز غير صالح." };
    next.daily_cap_coins = input.dailyCapCoins;
  }
  if (input.dailyCapCredits !== undefined) {
    if (!Number.isInteger(input.dailyCapCredits) || input.dailyCapCredits < 0 || input.dailyCapCredits > 100000) return { ok: false, message: "سقف الكريدت غير صالح." };
    next.daily_cap_credits = input.dailyCapCredits;
  }

  try {
    await pgQuery(
      `UPDATE economy_exchange_settings SET
         coins_to_credits_enabled = $1, credits_to_coins_enabled = $2,
         rate_coins_per_credit = $3, rate_coins_per_credit_out = $4,
         daily_cap_coins = $5, daily_cap_credits = $6, updated_at = now()
       WHERE id = 1`,
      [next.coins_to_credits_enabled, next.credits_to_coins_enabled, next.rate_coins_per_credit,
       next.rate_coins_per_credit_out, next.daily_cap_coins, next.daily_cap_credits],
    );
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "economy_exchange_settings", resource_id: "1",
      details: { input, effective: next }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: "تم تحديث إعدادات التبديل." };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "economy_exchange_settings", resource_id: "1",
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل التحديث — راجع سجل العمليات." };
  }
}

/** تعديل سعر/تفعيل/عرض باقة (كوينز أو كريدت). */
export async function updatePackPrice(input: {
  kind: "coins" | "credits";
  packId: string;
  price?: number;
  isActive?: boolean;
  originalPrice?: number | null;
  discountPercentage?: number | null;
  badgeAr?: string | null;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  if (!/^[0-9a-f-]{36}$/i.test(input.packId ?? "")) return { ok: false, message: "معرّف الحزمة غير صالح." };
  const table = input.kind === "coins" ? "coin_packs" : input.kind === "credits" ? "credit_packs" : null;
  if (!table) return { ok: false, message: "نوع الحزمة غير معروف." };

  const sets: string[] = [];
  const params: unknown[] = [];
  if (input.price !== undefined) {
    if (!Number.isFinite(input.price) || input.price < 0 || input.price > 100000) {
      return { ok: false, message: "السعر غير صالح." };
    }
    params.push(input.price);
    sets.push(`price = $${params.length}`);
  }
  if (input.isActive !== undefined) {
    params.push(input.isActive);
    sets.push(`is_active = $${params.length}`);
  }
  if (input.originalPrice !== undefined) {
    if (input.originalPrice !== null && (!Number.isFinite(input.originalPrice) || input.originalPrice < 0 || input.originalPrice > 100000)) {
      return { ok: false, message: "السعر قبل الخصم غير صالح." };
    }
    params.push(input.originalPrice);
    sets.push(`original_price = $${params.length}`);
  }
  if (input.discountPercentage !== undefined) {
    if (input.discountPercentage !== null && (!Number.isFinite(input.discountPercentage) || input.discountPercentage < 0 || input.discountPercentage > 95)) {
      return { ok: false, message: "نسبة الخصم لازم بين 0 و 95." };
    }
    params.push(input.discountPercentage);
    sets.push(`discount_percentage = $${params.length}`);
  }
  if (input.badgeAr !== undefined) {
    const badge = (input.badgeAr ?? "").trim().slice(0, 40) || null;
    params.push(badge);
    sets.push(`badge_ar = $${params.length}`);
  }
  if (sets.length === 0) return { ok: false, message: "مفيش تغييرات." };

  params.push(input.packId);
  try {
    const r = await pgQuery(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = $${params.length} RETURNING id`, params);
    if (r.length === 0) return { ok: false, message: "الحزمة غير موجودة." };
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: table, resource_id: input.packId,
      details: { changes: { price: input.price, is_active: input.isActive, original_price: input.originalPrice, discount_percentage: input.discountPercentage, badge_ar: input.badgeAr } }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: "تم تحديث الحزمة." };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: table, resource_id: input.packId,
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل التحديث — راجع سجل العمليات." };
  }
}

/** إنشاء حزمة جديدة (كوينز أو كريدت) من /admin/economy — تظهر فورًا في المتجر عند تفعيلها. */
export async function createPack(input: {
  kind: "coins" | "credits";
  titleAr: string;
  amount: number;
  price: number;
  currency?: string;
  sortOrder?: number;
  isActive?: boolean;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  const title = (input.titleAr ?? "").trim().slice(0, 60);
  if (title.length < 2) return { ok: false, message: "اسم الحزمة قصير جدًا." };
  if (!isPositiveInt(input.amount) || input.amount > MAX_AMOUNT) {
    return { ok: false, message: `المبلغ لازم رقم من 1 إلى ${MAX_AMOUNT}.` };
  }
  if (!Number.isFinite(input.price) || input.price <= 0 || input.price > 100000) {
    return { ok: false, message: "السعر لازم رقم أكبر من صفر." };
  }
  const currency = input.currency === "USD" ? "USD" : "EGP";
  const table = input.kind === "coins" ? "coin_packs" : "credit_packs";

  try {
    const r = await pgQuery<{ id: string }>(
      `INSERT INTO ${table} (title_ar, ${input.kind === "coins" ? "coins" : "credits"}, price, currency, is_active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [title, input.amount, input.price, currency, input.isActive !== false, isPositiveInt(input.sortOrder) ? input.sortOrder : 99],
    );
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: table, resource_id: r[0]?.id ?? "",
      details: { created: { title, amount: input.amount, price: input.price, currency } }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: `تم إنشاء حزمة «${title}».` };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: table, resource_id: "",
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل إنشاء الحزمة — راجع سجل العمليات." };
  }
}

/** إضافة رصيد يدوي لمستخدم (Coins أو Credits) من /admin/economy.
 *  Coins → add_coins_grant (المسار المركزي الوحيد، source_class='admin').
 *  Credits → grant_credits (service-only، p_source='bonus').
 *  كل محاولة بتتسجل في admin_audit_log. */
export async function grantUserBalance(input: {
  userId: string;
  kind: "coins" | "credits";
  amount: number;
  note?: string;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  const userId = (input.userId ?? "").trim();
  if (!isUuid(userId)) return { ok: false, message: "معرّف المستخدم غير صالح (لازم UUID)." };
  if (input.kind !== "coins" && input.kind !== "credits") {
    return { ok: false, message: "نوع الرصيد غير معروف." };
  }
  if (!isPositiveInt(input.amount) || input.amount > MAX_AMOUNT) {
    return { ok: false, message: `المبلغ لازم رقم من 1 إلى ${MAX_AMOUNT}.` };
  }
  const note = (input.note ?? "").trim().slice(0, 200);
  const refId = `admin:${actor.userId}:${crypto.randomUUID()}`;

  const db = createServiceClient();
  try {
    if (input.kind === "coins") {
      const { data: awarded, error } = await db.rpc("add_coins_grant", {
        p_user_id: userId,
        p_source: "admin_grant",
        p_source_class: "admin",
        p_ref_id: refId,
        p_amount: input.amount,
        p_metadata: { by: actor.userEmail ?? actor.userId, note: note || null },
      });
      if (error) throw error;
      if (!awarded || Number(awarded) !== input.amount) {
        await recordAuditLog({
          actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
          resource_type: "coin_grant", resource_id: userId,
          details: { reason: "add_coins_grant rejected (closed source or cap)", amount: input.amount }, result: "FAIL",
        });
        return { ok: false, message: "لم تُضف الكوينز (المصدر مقفول أو تجاوز السقف اليومي) — راجع قواعد المصادر." };
      }
    } else {
      // ⚠️ تاريخ انتهاء صريح — مينفعش null (نسخ قديمة من grant_credits بتحقنه كما هو وتكسر NOT NULL).
      const { error } = await db.rpc("grant_credits", {
        p_user_id: userId,
        p_amount: input.amount,
        p_expires_at: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
        p_source: "bonus",
        p_notes: note || `منح إداري من ${actor.userEmail ?? actor.userId}`,
      });
      if (error) throw error;
    }

    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: input.kind === "coins" ? "coin_grant" : "credit_grant", resource_id: userId,
      details: { amount: input.amount, kind: input.kind, ref_id: refId, note: note || null }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return {
      ok: true,
      message: input.kind === "coins"
        ? `تمت إضافة ${input.amount} كوين للمستخدم.`
        : `تمت إضافة ${input.amount} كريدت للمستخدم.`,
    };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "balance_grant", resource_id: userId,
      details: { kind: input.kind, amount: input.amount, reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: e instanceof Error ? `فشل المنح: ${e.message}` : "فشل المنح — راجع سجل العمليات." };
  }
}


/** ── كوبونات الخصم ──────────────────────────────────────────────────────── */

const COUPON_CODE_RE = /^[A-Z0-9_-]{3,30}$/;

/** إنشاء كوبون خصم جديد. */
export async function createCoupon(input: {
  code: string;
  kind: "all" | "plan" | "credits" | "coins";
  planKey?: string;
  discountPercentage: number;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  const code = (input.code ?? "").trim().toUpperCase();
  if (!COUPON_CODE_RE.test(code)) return { ok: false, message: "الكود لازم 3-30 حرف/رقم (لاتيني)." };
  if (!Number.isFinite(input.discountPercentage) || input.discountPercentage <= 0 || input.discountPercentage > 95) {
    return { ok: false, message: "نسبة الخصم لازم بين 1 و 95." };
  }
  const planKey = (input.planKey ?? "").trim().toLowerCase() || null;
  if (input.kind === "plan" && planKey && !["basic", "pro", "ultra"].includes(planKey)) {
    return { ok: false, message: "الباقة غير صالحة." };
  }
  const maxRedemptions = input.maxRedemptions ?? null;
  if (maxRedemptions !== null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1)) {
    return { ok: false, message: "سقف الاستخدام لازم رقم صحيح ≥ 1 أو فاضي." };
  }
  let expiresAt: string | null = null;
  if (input.expiresAt && input.expiresAt.trim() !== "") {
    const d = new Date(input.expiresAt);
    if (Number.isNaN(d.getTime())) return { ok: false, message: "تاريخ الانتهاء غير صالح." };
    expiresAt = d.toISOString();
  }

  try {
    const r = await pgQuery<{ id: string }>(
      `INSERT INTO public.coupons (code, kind, plan_key, discount_percentage, max_redemptions, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [code, input.kind, planKey, input.discountPercentage, maxRedemptions, expiresAt, actor.userId],
    );
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "coupon", resource_id: r[0]?.id ?? code,
      details: { created: { code, kind: input.kind, plan_key: planKey, discount_percentage: input.discountPercentage, max_redemptions: maxRedemptions, expires_at: expiresAt } }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: `تم إنشاء الكوبون «${code}» بخصم ${input.discountPercentage}%.` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    const duplicate = msg.includes("duplicate key");
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "coupon", resource_id: code, details: { reason: msg }, result: "FAIL",
    });
    return { ok: false, message: duplicate ? "الكود موجود بالفعل." : "فشل إنشاء الكوبون — راجع سجل العمليات." };
  }
}

/** تفعيل/تعطيل كوبون أو حذفه نهائيًا. */
export async function updateCoupon(input: { id: string; isActive?: boolean; delete?: boolean }): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }
  if (!isUuid(input.id ?? "")) return { ok: false, message: "معرّف الكوبون غير صالح." };

  try {
    if (input.delete) {
      await pgQuery(`DELETE FROM public.coupons WHERE id = $1`, [input.id]);
    } else if (input.isActive !== undefined) {
      await pgQuery(`UPDATE public.coupons SET is_active = $2 WHERE id = $1`, [input.id, input.isActive]);
    } else {
      return { ok: false, message: "مفيش تغييرات." };
    }
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "coupon", resource_id: input.id,
      details: { delete: input.delete === true, is_active: input.isActive }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: input.delete ? "تم حذف الكوبون." : "تم تحديث الكوبون." };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "coupon", resource_id: input.id,
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل التحديث — راجع سجل العمليات." };
  }
}

/** ── الحزم المجمعة ──────────────────────────────────────────────────────── */

/** إنشاء حزمة مجمعة (اشتراك + كريدت هدية) — تظهر في /plans عند تفعيلها. */
export async function createBundle(input: {
  titleAr: string;
  planKey: string;
  period: "weekly" | "monthly";
  bonusCredits: number;
  price: number;
  originalPrice?: number | null;
  badgeAr?: string | null;
  sortOrder?: number;
}): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }

  const title = (input.titleAr ?? "").trim().slice(0, 60);
  if (title.length < 2) return { ok: false, message: "اسم الحزمة قصير جدًا." };
  if (!["basic", "pro", "ultra"].includes(input.planKey)) return { ok: false, message: "الباقة غير صالحة." };
  if (input.period !== "weekly" && input.period !== "monthly") return { ok: false, message: "الفترة غير صالحة." };
  if (!isPositiveInt(input.bonusCredits) || input.bonusCredits > MAX_AMOUNT) {
    return { ok: false, message: `الكريدت الهدية لازم رقم من 0 إلى ${MAX_AMOUNT}.` };
  }
  if (!Number.isFinite(input.price) || input.price <= 0 || input.price > 100000) {
    return { ok: false, message: "السعر لازم رقم أكبر من صفر." };
  }
  const badge = (input.badgeAr ?? "").trim().slice(0, 40) || null;
  const originalPrice = input.originalPrice ?? null;
  const sortOrder = isPositiveInt(input.sortOrder) ? input.sortOrder : 99;

  try {
    const r = await pgQuery<{ id: string }>(
      `INSERT INTO public.bundles (title_ar, plan_key, period, bonus_credits, price, original_price, badge_ar, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [title, input.planKey, input.period, input.bonusCredits, input.price, originalPrice, badge, sortOrder],
    );
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "bundle", resource_id: r[0]?.id ?? "",
      details: { created: { title, plan_key: input.planKey, period: input.period, bonus_credits: input.bonusCredits, price: input.price } }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: `تم إنشاء الحزمة «${title}».` };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "bundle", resource_id: "",
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل إنشاء الحزمة — راجع سجل العمليات." };
  }
}

/** تفعيل/تعطيل حزمة مجمعة أو حذفها. */
export async function updateBundle(input: { id: string; isActive?: boolean; delete?: boolean }): Promise<BalancingActionResult> {
  let actor;
  try {
    ({ actor } = await requireAdminActor("rewards.manage"));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "غير مصرح" };
  }
  if (!isUuid(input.id ?? "")) return { ok: false, message: "معرّف الحزمة غير صالح." };

  try {
    if (input.delete) {
      await pgQuery(`DELETE FROM public.bundles WHERE id = $1`, [input.id]);
    } else if (input.isActive !== undefined) {
      await pgQuery(`UPDATE public.bundles SET is_active = $2 WHERE id = $1`, [input.id, input.isActive]);
    } else {
      return { ok: false, message: "مفيش تغييرات." };
    }
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "bundle", resource_id: input.id,
      details: { delete: input.delete === true, is_active: input.isActive }, result: "PASS",
    });
    revalidatePath("/admin/economy");
    return { ok: true, message: input.delete ? "تم حذف الحزمة." : "تم تحديث الحزمة." };
  } catch (e) {
    await recordAuditLog({
      actor: actor.userId, actor_email: actor.userEmail ?? null, action: "rewards.manage",
      resource_type: "bundle", resource_id: input.id,
      details: { reason: e instanceof Error ? e.message : "unknown" }, result: "FAIL",
    });
    return { ok: false, message: "فشل التحديث — راجع سجل العمليات." };
  }
}
