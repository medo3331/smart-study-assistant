"use server";

import { revalidatePath } from "next/cache";
import { createServiceClient } from "@/lib/supabase/admin";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { requireAdminActor } from "@/lib/admin/action-guard";
import { isUuid } from "@/lib/credits/grants";
import { activateSubscription } from "@/app/admin/actions/subscription-activate";
import { banUser, unbanUser } from "@/app/admin/actions/users-ban";

/**
 * 👑 إجراءات المالك — كلها owner-only (site.owner) وكلها مسجّلة في Audit Log.
 * مصدر الهوية دايمًا الجلسة (requireAdminActor) — لا UUID من العميل يُبنى عليه قرار.
 *
 * - منح/خصم كريدت: RPC grant_ai_credits على ai_credit_ledger (نفس مسار add-credits).
 * - تمديد الاشتراك: إزاحة expires_at للـentitlement النشط (نفس مصدر الحقيقة).
 * - إلغاء الاشتراك: RPC admin_revoke_subscription (db/56).
 */

export interface OwnerActionResult {
  ok: boolean;
  message: string;
  error?: string | null;
}

const DAY_MS = 86_400_000;

type OwnerCtx = { adminUserId: string; adminEmail: string | null };

async function withOwner(
  action: string,
  resourceType: string,
  userId: string,
  details: Record<string, unknown>,
  fn: (ctx: OwnerCtx) => Promise<string>
): Promise<OwnerActionResult> {
  let ctx: OwnerCtx;
  try {
    const guarded = await requireAdminActor("site.owner");
    ctx = { adminUserId: guarded.actor.userId!, adminEmail: guarded.actor.userEmail };
  } catch (error) {
    const message = error instanceof Error ? error.message : "غير مصرح";
    await recordAuditLog({
      actor: null, actor_email: null, action,
      resource_type: resourceType, resource_id: userId,
      details: { user_id: userId, reason: "authorization_denied", cause: message }, result: "BLOCKED",
    });
    return { ok: false, message, error: "authorization_denied" };
  }

  try {
    const message = await fn(ctx);
    await recordAuditLog({
      actor: ctx.adminUserId, actor_email: ctx.adminEmail, action,
      resource_type: resourceType, resource_id: userId,
      details: { user_id: userId, ...details }, result: "PASS",
    });
    return { ok: true, message };
  } catch (e) {
    const msg = (e as { message?: string })?.message || String(e);
    await recordAuditLog({
      actor: ctx.adminUserId, actor_email: ctx.adminEmail, action,
      resource_type: resourceType, resource_id: userId,
      details: { user_id: userId, error: msg, ...details }, result: "FAIL",
    });
    return { ok: false, message: `فشل: ${msg}`, error: "operation_failed" };
  }
}

export async function grantCredits(input: {
  userId: string;
  amount: number;
  note?: string;
}): Promise<OwnerActionResult> {
  const amount = Math.floor(input.amount);
  return withOwner("credits.manage", "ai_credits", input.userId, { operation: "grant", amount, note: input.note ?? null }, async () => {
    if (!isUuid(input.userId)) throw new Error("معرّف المستخدم غير صالح");
    if (!Number.isInteger(amount) || amount <= 0 || amount > 10000) {
      throw new Error("العدد غير صالح (1 إلى 10000)");
    }
    const db = createServiceClient();
    const refId = `owner-grant:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { error } = await db.rpc("grant_ai_credits", {
      p_user_id: input.userId,
      p_delta: amount,
      p_reason: "admin_grant",
      p_ref_id: refId,
      p_metadata: { source: "owner_command_center", note: input.note?.trim() || null, ref_id: refId },
    } as unknown as { p_user_id: string; p_delta: number; p_reason: string; p_ref_id: string });
    if (error) throw error;
    revalidatePath(`/owner/students/${input.userId}`);
    return `تم منح ${amount} كريدت (Ledger: admin_grant).`;
  });
}

export async function deductCredits(input: {
  userId: string;
  amount: number;
  note?: string;
}): Promise<OwnerActionResult> {
  const amount = Math.floor(input.amount);
  return withOwner("credits.manage", "ai_credits", input.userId, { operation: "deduct", amount, note: input.note ?? null }, async () => {
    if (!isUuid(input.userId)) throw new Error("معرّف المستخدم غير صالح");
    if (!Number.isInteger(amount) || amount <= 0 || amount > 10000) {
      throw new Error("العدد غير صالح (1 إلى 10000)");
    }
    const db = createServiceClient();
    const refId = `owner-deduct:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { error } = await db.rpc("grant_ai_credits", {
      p_user_id: input.userId,
      p_delta: -amount,
      p_reason: "admin_deduct",
      p_ref_id: refId,
      p_metadata: { source: "owner_command_center", note: input.note?.trim() || null, ref_id: refId },
    } as unknown as { p_user_id: string; p_delta: number; p_reason: string; p_ref_id: string });
    if (error) throw error;
    revalidatePath(`/owner/students/${input.userId}`);
    return `تم خصم ${amount} كريدت (Ledger: admin_deduct).`;
  });
}

export async function extendSubscription(input: {
  userId: string;
  days: number;
  note?: string;
}): Promise<OwnerActionResult> {
  const days = Math.floor(input.days);
  return withOwner("subscriptions.manage", "subscription", input.userId, { operation: "extend", days, note: input.note ?? null }, async ({ adminUserId }) => {
    if (!isUuid(input.userId)) throw new Error("معرّف المستخدم غير صالح");
    if (!Number.isInteger(days) || days <= 0 || days > 365) {
      throw new Error("المدة غير صالحة (1 إلى 365 يومًا)");
    }
    const db = createServiceClient();
    const { data: ent, error: entError } = await db
      .from("entitlements")
      .select("id, value, expires_at, metadata")
      .eq("user_id", input.userId)
      .eq("kind", "plan")
      .gt("expires_at", new Date().toISOString())
      .order("granted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (entError) throw entError;
    if (!ent?.expires_at) throw new Error("مفيش اشتراك نشط — استخدم تفعيل خطة جديد بدلًا من التمديد");

    const newExpires = new Date(new Date(ent.expires_at).getTime() + days * DAY_MS).toISOString();
    const metadata = {
      ...(typeof ent.metadata === "object" && ent.metadata !== null ? ent.metadata : {}),
      last_extended_at: new Date().toISOString(),
      last_extended_days: days,
      last_extended_by: adminUserId,
    };
    const { error: updError } = await db
      .from("entitlements")
      .update({ expires_at: newExpires, metadata })
      .eq("id", ent.id);
    if (updError) throw updError;
    revalidatePath(`/owner/students/${input.userId}`);
    const note = input.note?.trim() ? ` — السبب: ${input.note.trim()}` : "";
    return `تم تمديد خطة ${ent.value} ${days} يومًا حتى ${new Date(newExpires).toLocaleDateString("ar-EG")}${note}.`;
  });
}

export async function cancelSubscription(input: {
  userId: string;
  note?: string;
}): Promise<OwnerActionResult> {
  return withOwner("subscriptions.manage", "subscription", input.userId, { operation: "cancel", note: input.note ?? null }, async ({ adminUserId }) => {
    if (!isUuid(input.userId)) throw new Error("معرّف المستخدم غير صالح");
    const db = createServiceClient();
    const { data, error } = await db.rpc("admin_revoke_subscription", {
      p_user_id: input.userId,
      p_revoked_by: adminUserId,
      p_note: input.note?.trim() || "إلغاء يدوي عبر Owner Command Center",
    } as unknown as { p_user_id: string; p_revoked_by: string; p_note: string });
    if (error) {
      if (error.message?.includes("no active subscription")) {
        throw new Error("مفيش اشتراك نشط للإلغاء");
      }
      throw error;
    }
    revalidatePath(`/owner/students/${input.userId}`);
    const row = Array.isArray(data) ? data[0] : data;
    return `تم إلغاء اشتراك ${row?.plan_key ?? ""} وإرجاع الطالب للخطة المجانية.`;
  });
}

/**
 * تفعيل خطة للطالب — نفس مسار الإجراء الإداري activateSubscription
 * (subscriptions.manage + تحقق ملكية المستخدم + Audit داخلي).
 * المالك بيعدي الحارس بحكم site.owner (isOwner bypass في action-guard).
 */
export async function activateStudentSubscription(input: {
  userId: string;
  planKey: string;
  durationDays: number;
  note?: string;
}): Promise<OwnerActionResult> {
  if (!isUuid(input.userId)) {
    return { ok: false, message: "معرّف المستخدم غير صالح", error: "invalid_input" };
  }
  const res = await activateSubscription({
    recipientUserId: input.userId,
    planKey: input.planKey,
    durationDays: input.durationDays,
    note: input.note?.trim() || "تفعيل يدوي عبر Owner Command Center",
  });
  if (res.ok) revalidatePath(`/owner/students/${input.userId}`);
  return { ok: res.ok, message: res.message, error: res.error ?? null };
}

/** إرسال هدية كريدت — نفس مسار grant_ai_credits لكن reason='gift' ومميزة في الـLedger. */
export async function sendGift(input: {
  userId: string;
  amount: number;
  message?: string;
}): Promise<OwnerActionResult> {
  const amount = Math.floor(input.amount);
  return withOwner("credits.manage", "ai_credits", input.userId, { operation: "gift", amount, message: input.message ?? null }, async () => {
    if (!isUuid(input.userId)) throw new Error("معرّف المستخدم غير صالح");
    if (!Number.isInteger(amount) || amount <= 0 || amount > 10000) {
      throw new Error("العدد غير صالح (1 إلى 10000)");
    }
    const db = createServiceClient();
    const refId = `owner-gift:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { error } = await db.rpc("grant_ai_credits", {
      p_user_id: input.userId,
      p_delta: amount,
      p_reason: "gift",
      p_ref_id: refId,
      p_metadata: { source: "owner_command_center", kind: "gift", message: input.message?.trim() || null, ref_id: refId },
    } as unknown as { p_user_id: string; p_delta: number; p_reason: string; p_ref_id: string });
    if (error) throw error;
    revalidatePath(`/owner/students/${input.userId}`);
    return `تم إرسال هدية ${amount} كريدت (Ledger: gift).`;
  });
}

/** حظر الحساب — نفس مسار users-ban الإداري (users.ban + Audit داخلي). */
export async function banStudent(input: {
  userId: string;
  userCode: string | null;
  reason: string;
}): Promise<OwnerActionResult> {
  const res = await banUser(input.userId, input.userCode, input.reason.trim() || "قرار إداري من المالك");
  if (res.ok) revalidatePath(`/owner/students/${input.userId}`);
  return { ok: res.ok, message: res.message, error: res.error ?? null };
}

/** فك الحظر — نفس مسار users-ban الإداري (users.unban + Audit داخلي). */
export async function unbanStudent(input: {
  userId: string;
  userCode: string | null;
}): Promise<OwnerActionResult> {
  const res = await unbanUser(input.userId, input.userCode);
  if (res.ok) revalidatePath(`/owner/students/${input.userId}`);
  return { ok: res.ok, message: res.message, error: res.error ?? null };
}
