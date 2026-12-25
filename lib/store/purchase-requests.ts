/**
 * مساعدات طلبات الشراء (متجر الكريدت + الاشتراكات) — مشتركة بين الـ API والأدمن.
 *
 * إشعار المالك/الأدمن: `notifications` سياسة القراءة فيها (user_id null أو صاحبها)
 * — إذًا الإشعار الإداري يُدرَج لكل حساب أدمن/م OWNER على حدة (لن يراه المستخدمون).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceClient } from "@/lib/supabase/admin";
import { generateOrderReference, ORDER_REFERENCE_MAX_ATTEMPTS } from "@/lib/store/order-reference-server";

export type PurchaseRequestRow = {
  id: string;
  user_id: string;
  /** مرجع الطلب البشري (MG-XXXX) — بيتكتب في ملاحظة التحويل ويُطابَق يدويًا. */
  order_reference: string | null;
  kind: "credits" | "plan" | "coins" | "bundle";
  pack_id: string | null;
  credits: number | null;
  coin_pack_id: string | null;
  coins: number | null;
  plan_key: string | null;
  plan_duration_days: number | null;
  bundle_id: string | null;
  coupon_code: string | null;
  discount_amount: number | null;
  amount: number | null;
  currency: string;
  status: "awaiting_payment" | "payment_submitted" | "approved" | "rejected" | "cancelled";
  payment_method: string | null;
  payment_reference: string | null;
  user_note: string | null;
  admin_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  ticket_id: string | null;
  created_at: string;
  updated_at: string;
};

/** يرسل إشعارًا لكل الأدمنز/المالك (best-effort — لا يكسر إنشاء الطلب). */
export async function notifyAdmins(params: {
  title: string;
  message: string;
  type?: "info" | "warning";
}): Promise<void> {
  try {
    const db = createServiceClient();
    const { data: admins } = await db.from("site_admins").select("user_id");
    const ids = ((admins ?? []) as Array<{ user_id?: string | null }>)
      .map((a) => a.user_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (ids.length === 0) return;
    await db.from("notifications").insert(
      ids.map((userId) => ({
        user_id: userId,
        title: params.title,
        message: params.message,
        type: params.type ?? "info",
      }))
    );
  } catch (error) {
    console.warn("[purchase-requests] admin notification failed (non-blocking):", error);
  }
}

/** يرسل إشعارًا لمستخدم واحد (best-effort). */
export async function notifyUser(userId: string, title: string, message: string): Promise<void> {
  try {
    const db = createServiceClient();
    await db.from("notifications").insert({ user_id: userId, title, message, type: "info" });
  } catch (error) {
    console.warn("[purchase-requests] user notification failed (non-blocking):", error);
  }
}

/**
 * إنشاء تذكرة دعم لطلب اشتراك مُرسل عبر رسايل الدعم، وربطها بالطلب.
 * تستخدم المخطط الحي: support_tickets (title/description/category) + support_messages.
 * service client (يتجاوز RLS) — best-effort: يرجع null عند الفشل دون كسر الطلب.
 */
export async function createSupportTicketForRequest(params: {
  userId: string;
  requestId: string;
  planLabel: string;
  durationDays: number;
  amount: number | null;
  currency: string;
}): Promise<string | null> {
  try {
    const db = createServiceClient();
    const title = `طلب اشتراك — باقة ${params.planLabel} (${params.durationDays} يوم)`;
    const body = [
      `أريد الاشتراك في باقة ${params.planLabel} لمدة ${params.durationDays} يوم.`,
      `المبلغ: ${params.amount != null ? `${Number(params.amount).toFixed(2)} ${params.currency}` : "—"}.`,
      `رقم الطلب: ${params.requestId}`,
      `بعد تحويل المبلغ هأكد الدفع من صفحة الطلب، وأرجو المراجعة والتفعيل.`,
    ].join("\n");
    const { data: ticket, error: ticketError } = await db
      .from("support_tickets")
      .insert({ user_id: params.userId, title, description: body, category: "payment", status: "open", priority: "normal" })
      .select("id")
      .single();
    if (ticketError || !ticket) return null;
    await db.from("support_messages").insert({
      ticket_id: ticket.id,
      author_id: params.userId,
      author_role: "user",
      body,
    });
    await db
      .from("purchase_requests")
      .update({ ticket_id: ticket.id })
      .eq("id", params.requestId);
    return ticket.id;
  } catch (error) {
    console.warn("[purchase-requests] support ticket creation failed (non-blocking):", error);
    return null;
  }
}

/** إضافة رد الإدارة في محادثة الدعم المرتبطة بالطلب — best-effort. resolve=true يقفل التذكرة. */
export async function appendTicketAdminReply(
  ticketId: string | null,
  authorId: string,
  message: string,
  resolve = false
): Promise<void> {
  if (!ticketId) return;
  try {
    const db = createServiceClient();
    await db.from("support_messages").insert({
      ticket_id: ticketId,
      author_id: authorId,
      author_role: "admin",
      body: message.slice(0, 5000),
    });
    await db
      .from("support_tickets")
      .update(
        resolve
          ? { status: "resolved", resolved_at: new Date().toISOString(), updated_at: new Date().toISOString() }
          : { status: "in_progress", updated_at: new Date().toISOString() }
      )
      .eq("id", ticketId);
  } catch (error) {
    console.warn("[purchase-requests] ticket reply failed (non-blocking):", error);
  }
}

/* ==========================================================================
   مرجع الطلب (MG-XXXX) — إنشاء الطلب مع المرجع
   ==========================================================================
   المرجع بيتولّد في التطبيق (lib/store/order-reference.ts) عشان الرد يرجّعه
   فورًا للمستخدم، والـtrigger في db/188 بيملأ الفراغ لو جاي NULL.

   ⚠️ توافق: لو migration 188 لسه ما اتطبقتش على القاعدة، عمود
   `order_reference` مش موجود والإدخال بيرجع 42703. ساعتها بنعيد الإدخال
   من غير العمود — الطلب يتم عادي والمرجع بيبقى null، والواجهة بتقول
   «المرجع هيتولد بعد تفعيل النظام» بدل ما تفشل عملية الشراء كلها. */

type DbError = { code?: string | null; message?: string | null } | null | undefined;

/** 42703 = undefined_column. Supabase بيرجّع أحيانًا رسالة schema cache بدل الكود. */
export function isMissingOrderReferenceColumn(error: DbError): boolean {
  if (!error) return false;
  if (error.code === "42703") return true;
  const message = (error.message ?? "").toLowerCase();
  return message.includes("order_reference") && (message.includes("column") || message.includes("schema cache"));
}

/** 23505 = unique_violation — هنا تحديدًا على فهرس المرجع. */
export function isOrderReferenceCollision(error: DbError): boolean {
  if (!error || error.code !== "23505") return false;
  return (error.message ?? "").toLowerCase().includes("order_reference");
}

export type InsertPurchaseRequestResult =
  | { ok: true; id: string; orderReference: string | null }
  | { ok: false; reason: "insert_failed" };

/**
 * إدخال طلب شراء بمرجع بشري.
 * - تصادم المرجع (نادر: 28^4 احتمال) ⇒ محاولة جديدة.
 * - العمود مش موجود ⇒ إدخال من غير مرجع (تدهور آمن).
 */
export async function insertPurchaseRequestWithReference(
  client: SupabaseClient,
  payload: Record<string, unknown>,
): Promise<InsertPurchaseRequestResult> {
  for (let attempt = 0; attempt < ORDER_REFERENCE_MAX_ATTEMPTS; attempt += 1) {
    const orderReference = generateOrderReference();
    const { data, error } = await client
      .from("purchase_requests")
      .insert({ ...payload, order_reference: orderReference })
      .select("id, order_reference")
      .single();

    if (!error && data) {
      const row = data as { id: string; order_reference?: string | null };
      return { ok: true, id: row.id, orderReference: row.order_reference ?? orderReference };
    }

    if (isMissingOrderReferenceColumn(error)) {
      const fallback = await client.from("purchase_requests").insert(payload).select("id").single();
      if (fallback.error || !fallback.data) return { ok: false, reason: "insert_failed" };
      return { ok: true, id: (fallback.data as { id: string }).id, orderReference: null };
    }

    if (!isOrderReferenceCollision(error)) return { ok: false, reason: "insert_failed" };
  }
  return { ok: false, reason: "insert_failed" };
}
