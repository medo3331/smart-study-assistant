// ============================================================
// EPIC-3 — Subscription Management (View / Extend / Revoke)
// ============================================================

"use server";

import { createServiceClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { requireAdminActor, ActionAuthError } from "@/lib/admin/action-guard";
import type { ActorContext } from "@/lib/policy";

// ── Local row types (Supabase client is created without a Database generic) ──
interface ProfileRow {
  id: string;
  email: string | null;
  display_name: string | null;
  public_user_code?: string | null;
}

interface UserCodeRow {
  user_id: string;
  code: string;
  is_active: boolean;
}

/** entitlements row as selected in extendSubscription (id, value, expires_at). */
interface EntitlementIdRow {
  id: string;
  value: string;
  expires_at: string | null;
}

interface PlanRow {
  name: string;
  display_name_ar: string | null;
  messages_per_day: number | null;
  uploads_per_day: number | null;
}

export interface SubscriptionStatus {
  user_id: string;
  user_email: string | null;
  user_display_name: string | null;
  user_code: string | null;
  public_user_code: string | null;
  current_plan_key: string;
  current_plan_name: string;
  activation_id: string | null;
  activation_created_at: string | null;
  activation_duration_days: number | null;
  activation_note: string | null;
  activation_activated_by: string | null;
  entitlement_expires_at: string | null;
  entitlement_kind: string | null;
  entitlement_value: string | null;
  messages_24h: number;
  uploads_today: number;
  message_limit: number | null;
  upload_limit: number | null;
  quota_updated_at: string | null;
}

export interface SubscriptionActionResult {
  ok: boolean;
  message: string;
}

export interface ExtendSubscriptionResult extends SubscriptionActionResult {
  previousExpiry: string | null;
  newExpiry: string | null;
  entitlementExtended: boolean;
}

/** Unexpected-error message extraction preserving the original `e?.message || String(e)` behavior. */
function unexpectedErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message || String(e) : String(e);
}

/**
 * ⚠️ أمان (P0، 2026-11): كل الدوال هنا كانت بتاخد `adminUserId`/`adminEmail`
 * من المتصل، و`getSubscriptionStatus` ما كانش فيها أي فحص خالص (service_role).
 * دلوقتي الهوية من الجلسة فقط.
 */

export async function getSubscriptionStatus(userIdOrCode: string): Promise<SubscriptionStatus | null> {
  // قراءة بيانات مستخدم (إيميل/خطة) بـ service_role — لازم صلاحية قراءة.
  try {
    await requireAdminActor("users.read");
  } catch (e) {
    if (e instanceof ActionAuthError) return null;
    throw e;
  }

  const supabase = createServiceClient();
  try {
    // Try by UUID first
    let userRow: (ProfileRow & { user_code?: string | null }) | null = null;
    try {
      const { data } = await supabase.from("profiles").select("id, email, display_name, public_user_code").eq("id", userIdOrCode.trim()).maybeSingle();
      if (data) userRow = data as ProfileRow;
    } catch {}

    // If not found, try by user_code (MAG-XXX-XXXX)
    if (!userRow) {
      const { data: codeRow } = await supabase.from("user_codes").select("user_id, code, is_active").eq("code", userIdOrCode.trim()).maybeSingle();
      if (codeRow) {
        const typedCodeRow = codeRow as UserCodeRow;
        const { data: profileData } = await supabase.from("profiles").select("id, email, display_name, public_user_code").eq("id", typedCodeRow.user_id).maybeSingle();
        if (profileData) userRow = { ...(profileData as ProfileRow), user_code: typedCodeRow.code };
      }
    }

    if (!userRow) return null;

    const userId = userRow.id;
    const userEmail = userRow.email;
    const userName = userRow.display_name;

    // Get current entitlement (plan)
    const { data: entitlementRow } = await supabase
      .from("entitlements")
      .select("kind, value, expires_at, metadata")
      .eq("user_id", userId)
      .eq("kind", "plan")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    // Get latest activation
    const { data: activationRow } = await supabase
      .from("subscription_activations")
      .select("id, user_code, user_id, plan_key, duration_days, activated_by, note, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    // Get plan info
    let planName = "Free";
    let messageLimit: number | null = null;
    let uploadLimit: number | null = null;
    const planKey = entitlementRow?.value || activationRow?.plan_key || "free";
    const { data: planData } = await supabase.from("subscription_plans").select("name, display_name_ar, messages_per_day, uploads_per_day").eq("plan_key", planKey).maybeSingle();
    if (planData) {
      const plan = planData as PlanRow;
      planName = plan.display_name_ar || plan.name || planKey;
      messageLimit = plan.messages_per_day ?? null;
      uploadLimit = plan.uploads_per_day ?? null;
    }

    // Get quota usage (simplified — real quota tracking requires additional logic)
    const { data: quotaRow } = await supabase.from("subscription_quotas").select("messages_24h, uploads_today, updated_at").eq("user_id", userId).maybeSingle();

    return {
      user_id: userId,
      user_email: userEmail,
      user_display_name: userName,
      user_code: userRow.user_code || null,
      public_user_code: userRow.public_user_code || null,
      current_plan_key: planKey,
      current_plan_name: planName,
      activation_id: activationRow?.id || null,
      activation_created_at: activationRow?.created_at || null,
      activation_duration_days: activationRow?.duration_days || null,
      activation_note: activationRow?.note || null,
      activation_activated_by: activationRow?.activated_by || null,
      entitlement_expires_at: entitlementRow?.expires_at || null,
  entitlement_kind: entitlementRow?.kind || null,
  entitlement_value: entitlementRow?.value || null,
  messages_24h: quotaRow?.messages_24h || 0,
  uploads_today: quotaRow?.uploads_today || 0,
  message_limit: messageLimit,
  upload_limit: uploadLimit,
  quota_updated_at: quotaRow?.updated_at || null,
};
  } catch {
    return null;
  }
}


export async function resetSubscriptionQuota(
  userIdOrCode: string
): Promise<SubscriptionActionResult> {
  const lookup = (userIdOrCode || "").trim();

  let actor: ActorContext;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (e) {
    if (e instanceof ActionAuthError) return { ok: false, message: e.message };
    throw e;
  }

  const adminUserId = actor.userId!;
  const adminEmail = actor.userEmail;
  const auditBase = { actor: adminUserId, actor_email: adminEmail, action: "subscriptions.manage" as const, resource_type: "subscription_quota", resource_id: lookup || null };
  const db = createServiceClient();
  try {
    if (!lookup) return { ok: false, message: "معرّف المستخدم مطلوب" };
    let userId = lookup;
    const { data: profile } = await db.from("profiles").select("id").eq("id", lookup).maybeSingle();
    if (!profile) {
      const { data: codeRow } = await db.from("user_codes").select("user_id").eq("code", lookup).maybeSingle();
      if (codeRow) userId = (codeRow as { user_id: string }).user_id;
      else {
        await recordAuditLog({ ...auditBase, details: { op: "quota_reset", reason: "user_not_found" }, result: "FAIL" });
        return { ok: false, message: "المستخدم غير موجود" };
      }
    }
    const nowIso = new Date().toISOString();
    const { error } = await db.from("subscription_quotas").upsert({ user_id: userId, messages_24h: 0, uploads_today: 0, last_reset_at: nowIso, updated_at: nowIso }, { onConflict: "user_id" });
    if (error) {
      await recordAuditLog({ ...auditBase, details: { op: "quota_reset", user_id: userId, reason: "update_failed", error: error.message }, result: "FAIL" });
      return { ok: false, message: "فشل إعادة التعيين: " + error.message };
    }
    await recordAuditLog({ ...auditBase, resource_id: userId, details: { op: "quota_reset", user_id: userId }, result: "PASS" });
    return { ok: true, message: "تم إعادة تعيين الحصص" };
  } catch (e: unknown) {
    const msg = unexpectedErrorMessage(e);
    await recordAuditLog({ ...auditBase, details: { op: "quota_reset", reason: "unexpected_error", error: msg }, result: "FAIL" });
    return { ok: false, message: "خطأ غير متوقع: " + msg };
  }
}


export async function revokeSubscription(
  userIdOrCode: string,
  note: string | null = null
): Promise<SubscriptionActionResult> {
  const lookup = (userIdOrCode || "").trim();
  const db = createServiceClient();

  let actor: ActorContext;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (e) {
    if (e instanceof ActionAuthError) return { ok: false, message: e.message };
    throw e;
  }

  const adminUserId = actor.userId!;
  const adminEmail = actor.userEmail;
  const auditBase = { actor: adminUserId, actor_email: adminEmail, action: "subscriptions.manage" as const, resource_type: "subscription", resource_id: lookup || null };
  try {
    if (!actor.isOwner) {
      await recordAuditLog({ ...auditBase, details: { op: "revoke", reason: "non_owner_attempt" }, result: "BLOCKED" });
      return { ok: false, message: "غير مصرح: الإلغاء متاح لـ Owner فقط" };
    }
    if (!lookup) {
      await recordAuditLog({ ...auditBase, details: { op: "revoke", reason: "missing_lookup" }, result: "FAIL" });
      return { ok: false, message: "معرّف المستخدم مطلوب" };
    }
    let userRow: ProfileRow | null = null;
    try {
      const { data } = await db.from("profiles").select("id, email, display_name").eq("id", lookup).maybeSingle();
      if (data) userRow = data as ProfileRow;
    } catch {}
    if (!userRow) {
      const { data: codeRow } = await db.from("user_codes").select("user_id").eq("code", lookup).maybeSingle();
      if (codeRow) {
        const { data: profileData } = await db.from("profiles").select("id, email, display_name").eq("id", (codeRow as { user_id: string }).user_id).maybeSingle();
        if (profileData) userRow = profileData as ProfileRow;
      }
    }
    if (!userRow) {
      await recordAuditLog({ ...auditBase, details: { op: "revoke", reason: "user_not_found" }, result: "FAIL" });
      return { ok: false, message: "المستخدم غير موجود" };
    }
    const userId = userRow.id;
    const { data: latest, error: lookupError } = await db.from("subscription_activations").select("id, plan_key").eq("user_id", userId).is("revoked_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (lookupError) {
      await recordAuditLog({ ...auditBase, details: { op: "revoke", user_id: userId, reason: "activation_lookup_failed", error: lookupError.message }, result: "FAIL" });
      return { ok: false, message: "تعذر التحقق من الاشتراك: " + lookupError.message };
    }
    if (!latest) {
      await recordAuditLog({ ...auditBase, details: { op: "revoke", user_id: userId, reason: "no_active_activation" }, result: "FAIL" });
      return { ok: false, message: "لا يوجد اشتراك نشط للإلغاء" };
    }
    const { data: revokedRows, error: revokeError } = await db.rpc("admin_revoke_subscription", {
      p_user_id: userId,
      p_revoked_by: adminUserId,
      p_note: note,
    });
    if (revokeError) {
      await recordAuditLog({ ...auditBase, details: { op: "revoke", user_id: userId, reason: "atomic_revoke_failed", error: revokeError.message }, result: "FAIL" });
      const missing = revokeError.code === "PGRST202" || revokeError.message.includes("admin_revoke_subscription");
      return { ok: false, message: missing ? "يلزم تطبيق db/56-admin-user-operations-center.sql لإلغاء الاشتراك وتحديث الخطة والحصة معًا." : "فشل الإلغاء: " + revokeError.message };
    }
    await recordAuditLog({ ...auditBase, resource_id: userId, details: { op: "revoke", user_id: userId, activation_id: Array.isArray(revokedRows) ? revokedRows[0]?.activation_id : latest.id, plan_key: latest.plan_key, note: note || null }, result: "PASS" });
    revalidatePath("/admin/subscriptions");
    revalidatePath(`/admin/users/${userId}`);
    return { ok: true, message: "تم إلغاء الاشتراك وتحديث الخطة والحصة إلى Free" };
  } catch (e: unknown) {
    const msg = unexpectedErrorMessage(e);
    await recordAuditLog({ ...auditBase, details: { op: "revoke", reason: "unexpected_error", error: msg }, result: "FAIL" });
    return { ok: false, message: "خطأ غير متوقع: " + msg };
  }
}

// ============================================================
// Phase 4.5 — تمديد اشتراك فعلي (كتب في subscription_activations
// + تمديد entitlements.expires_at + تسجيل audit_log إلزامي)
// ============================================================


/**
 * تمديد اشتراك مستخدم — نفس درجة حماية activateSubscription: **Owner فقط**
 * (أي محاولة أخرى → BLOCKED صريح في audit_log مش مجرد رفض).
 *
 * المنطق (وقت التشغيل = الحين):
 * 1. فحص الدور: role === "owner" || isOwnerEmail — وإلا audit BLOCKED.
 * 2. تحديد المستخدم: UUID في profiles أو كود MAG في user_codes.
 * 3. لازم يبقى عند آخر تفعيل غير ملغٍ — مفيش اشتراك = FAIL صريح
 *    ("تمديد" مش "تفعيل جديد" — التفعيل شغله activateSubscription).
 * 4. الانتهاء السابق = latest.created_at + latest.duration_days (الجدول مالهوش
 *    عمود expires_at — الانتهاء محسوب، راجع db/epic2-admin-rbac-audit-schema.sql).
 * 5. صف التفعيل الجديد: duration_days = المتبقي (بصفر لو انتهى) + أيام التمديد.
 * 6. entitlements النشط: expires_at موجود = + أيام التمديد؛ NULL = امتياز دائم
 *    بدون تغيير (مُوثّق)؛ مفيش اشتراك نشط = بدون اختراع (entitlement_extended=false).
 * 7. audit_log: subscriptions.manage بالتفاصيل (old/new expiry + activation id).
 */
export async function extendSubscription(
  userIdOrCode: string,
  durationDays: number,
  note: string | null
): Promise<ExtendSubscriptionResult> {
  const lookup = (userIdOrCode || "").trim();
  const extraDays = Math.floor(durationDays);

  let actor: ActorContext;
  try {
    ({ actor } = await requireAdminActor("subscriptions.manage"));
  } catch (e) {
    if (e instanceof ActionAuthError) {
      return { ok: false, message: e.message, previousExpiry: null, newExpiry: null, entitlementExtended: false };
    }
    throw e;
  }

  const adminUserId = actor.userId!;
  const adminEmail = actor.userEmail;
  const auditBase = {
    actor: adminUserId,
    actor_email: adminEmail,
    action: "subscriptions.manage" as const,
    resource_type: "subscription",
    resource_id: lookup || null,
  };

  if (!lookup || !Number.isFinite(extraDays) || extraDays < 1 || extraDays > 365) {
    await recordAuditLog({
      ...auditBase,
      details: { op: "extend", lookup, duration_days: durationDays, reason: "invalid_input" },
      result: "FAIL",
    });
    return { ok: false, message: "بيانات غير صالحة: الكود/UUID أو المدة (1–365 يوم)", previousExpiry: null, newExpiry: null, entitlementExtended: false };
  }

  try {
    // ── 1) حماية Owner-only (نفس activateSubscription — مش مجرد إخفاء زر)
    // الهوية من الجلسة (فوق) — مفيش resolveActor بباراميترات.
    if (!actor.isOwner) {
      await recordAuditLog({
        ...auditBase,
        details: { op: "extend", lookup, duration_days: extraDays, rejected_by: adminUserId, reason: "non_owner_attempt_rejected" },
        result: "BLOCKED",
      });
      return { ok: false, message: "غير مصرح: تمديد الاشتراكات متاح لـ Owner فقط", previousExpiry: null, newExpiry: null, entitlementExtended: false };
    }

    const db = createServiceClient();

    // ── 2) تحديد المستخدم: UUID ثم كود
    let userRow: { id: string; code: string | null } | null = null;
    const uuidOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lookup);
    if (uuidOk) {
      const { data } = await db.from("profiles").select("id, public_user_code").eq("id", lookup).maybeSingle();
      if (data) {
        const profile = data as Pick<ProfileRow, "id" | "public_user_code">;
        userRow = { id: profile.id, code: profile.public_user_code || null };
      }
    }
    if (!userRow) {
      const { data: codeRow } = await db.from("user_codes").select("code, user_id, is_active").eq("code", lookup).maybeSingle();
      if (codeRow) {
        const typedCodeRow = codeRow as UserCodeRow;
        if (typedCodeRow.is_active) userRow = { id: typedCodeRow.user_id, code: typedCodeRow.code };
      }
    }
    if (!userRow) {
      await recordAuditLog({
        ...auditBase,
        details: { op: "extend", lookup, reason: "user_not_found_or_code_inactive" },
        result: "FAIL",
      });
      return { ok: false, message: "المستخدم غير موجود أو الكود غير نشط", previousExpiry: null, newExpiry: null, entitlementExtended: false };
    }
    // ── 3) آخر تفعيل غير ملغٍ (لازم يوجد — التمديد مش تفعيل جديد)
    const { data: latest } = await db
      .from("subscription_activations")
      .select("id, user_code, plan_key, duration_days, created_at, note")
      .eq("user_id", userRow.id)
      .is("revoked_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latest) {
      await recordAuditLog({
        ...auditBase,
        resource_id: userRow.code || userRow.id,
        details: { op: "extend", user_id: userRow.id, reason: "no_active_activation_to_extend" },
        result: "FAIL",
      });
      return { ok: false, message: "مفيش اشتراك نشط يُمدَّد — فعّل اشتراك أولًا (التفعيل اليدوي بالأسفل)", previousExpiry: null, newExpiry: null, entitlementExtended: false };
    }

    // يجب أن يملك كودًا (subscription_activations.user_code FK NOT NULL)
    const userCode = userRow.code || latest.user_code;
    if (!userCode) {
      await recordAuditLog({
        ...auditBase,
        resource_id: userRow.id,
        details: { op: "extend", user_id: userRow.id, reason: "user_has_no_user_code" },
        result: "FAIL",
      });
      return { ok: false, message: "المستخدم مالهوش user_code مرتبط (مطلوب لصف التفعيل)", previousExpiry: null, newExpiry: null, entitlementExtended: false };
    }

    // ── 4) الانتهاء السابق = created_at + duration_days
    const prevCreated = new Date(latest.created_at);
    const prevExpiryMs = prevCreated.getTime() + latest.duration_days * 86400_000;
    const nowMs = Date.now();
    const remainingDays = prevExpiryMs > nowMs ? Math.ceil((prevExpiryMs - nowMs) / 86400_000) : 0;
    const newDuration = remainingDays + extraDays;
    const newExpiryMs = nowMs + newDuration * 86400_000;
    const previousExpiryIso = new Date(prevExpiryMs).toISOString();
    const newExpiryIso = new Date(newExpiryMs).toISOString();

    // ── 5) صف التفعيل الجديد (التسجيل داخل subscription_activations زي ما طُلب)
    const extendNote = `تمديد +${extraDays} يوم (متبقٍ ${remainingDays}) — ${note || "من لوحة التحكم"}`;
    const { data: newRow, error: insertErr } = await db
      .from("subscription_activations")
      .insert({
        user_code: userCode,
        user_id: userRow.id,
        plan_key: latest.plan_key,
        duration_days: newDuration,
        activated_by: adminUserId,
        note: extendNote,
      })
      .select("id")
      .single();

    if (insertErr) {
      await recordAuditLog({
        ...auditBase,
        resource_id: userCode,
        details: { op: "extend", user_id: userRow.id, plan_key: latest.plan_key, reason: "insert_failed", error: insertErr.message },
        result: "FAIL",
      });
      return { ok: false, message: "فشل تسجيل التمديد: " + insertErr.message, previousExpiry: previousExpiryIso, newExpiry: null, entitlementExtended: false };
    }
    // ── 6) تمديد entitlement النشط (best-effort موثّق — مش اختراع امتيازات)
    let entitlementExtended = false;
    let entitlementNote = "no_active_entitlement";
    const { data: ent } = await db
      .from("entitlements")
      .select("id, value, expires_at")
      .eq("user_id", userRow.id)
      .eq("kind", "plan")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (ent) {
      const typedEnt = ent as EntitlementIdRow;
      if (typedEnt.expires_at == null) {
        // امتياز دائم (expires_at NULL) — التمديد ما لهش معنى، بدون تغيير
        entitlementNote = "permanent_entitlement_unchanged";
      } else {
        const entMs = new Date(typedEnt.expires_at).getTime();
        const baseMs = entMs > nowMs ? entMs : nowMs; // من الانتهاء الحالي أو من الآن لو انتهى
        const targetIso = new Date(baseMs + extraDays * 86400_000).toISOString();
        const { error: updErr } = await db
          .from("entitlements")
          .update({ expires_at: targetIso })
          .eq("id", typedEnt.id);
        if (!updErr) {
          entitlementExtended = true;
          entitlementNote = `extended:${typedEnt.expires_at}→${targetIso}`;
        } else {
          entitlementNote = "update_failed:" + updErr.message;
        }
      }
    }

    // ── 7) audit PASS بالتفاصيل الكاملة
    const audit = await recordAuditLog({
      ...auditBase,
      resource_id: userCode,
      details: {
        op: "extend",
        user_id: userRow.id,
        plan_key: latest.plan_key,
        previous_activation_id: latest.id,
        new_activation_id: (newRow as { id: string } | null)?.id || null,
        extra_days: extraDays,
        remaining_days: remainingDays,
        new_duration_days: newDuration,
        previous_expiry: previousExpiryIso,
        new_expiry: newExpiryIso,
        entitlement_extended: entitlementExtended,
        entitlement_note: entitlementNote,
        note: note || null,
      },
      result: "PASS",
    });

    return {
      ok: true,
      message: `تم التمديد ${extraDays} يوم — الانتهاء من ${previousExpiryIso.slice(0, 10)} إلى ${newExpiryIso.slice(0, 10)}${entitlementExtended ? " + تمديد entitlement" : ` (${entitlementNote})`}${audit.error ? " — ⚠️ فشل تسجيل audit" : ""}`,
      previousExpiry: previousExpiryIso,
      newExpiry: newExpiryIso,
      entitlementExtended,
    };
  } catch {
    await recordAuditLog({
      ...auditBase,
      details: { op: "extend", lookup, reason: "unexpected_error" },
      result: "FAIL",
    });
    return { ok: false, message: "خطأ غير متوقع أثناء التمديد", previousExpiry: null, newExpiry: null, entitlementExtended: false };
  }
}
