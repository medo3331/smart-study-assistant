// ============================================================
// EPIC-2 / Rewards — Issue Reward (Server Action)
// Owner only (rewards.manage). Audit: rewards.manage (DISTINCT from subscriptions.manage)
// Reuses subscription_activations mechanism for trial_week/pro_week,
// but audit clearly marks it as a REWARD operation.
// ============================================================

"use server";

import { createServiceClient } from "@/lib/supabase/admin";
import { recordAuditLog } from "@/lib/admin/audit-log-record";
import { requireAdminActor, ActionAuthError } from "@/lib/admin/action-guard";
import { isUuid } from "@/lib/credits/grants";

export type RewardType = "limit_boost" | "trial_week" | "pro_week" | "upload_credits";

export interface IssueRewardInput {
  recipientUserId?: string; // UUID from auth.users / profiles (يُفضل recipientEmail)
  recipientEmail?: string;  // البريد الإلكتروني — يُحلّ لـ UUID سيرفر-side
  rewardType: RewardType;
  rewardValue: number;     // e.g., +50 for limit_boost, 7 for trial/pro week, 10 for upload_credits
  durationDays?: number | null; // only for trial/pro week
  note?: string;
}

export interface IssueRewardResult {
  ok: boolean;
  message: string;
  rewardId?: string | null;
  auditId?: string | null;
  error?: string | null;
  subscriptionActivationUsed?: boolean; // true when trial/pro week triggers subscription_activations
}

export async function issueReward(
  input: IssueRewardInput
): Promise<IssueRewardResult> {
  try {
    // ── EPIC-2 Authorization Guard: ONLY Owner (rewards.manage = owner only)
    // ⚠️ الهوية من الجلسة — كانت adminUserId/adminEmail باراميترات من المتصل.
    let actor;
    try {
      ({ actor } = await requireAdminActor("rewards.manage"));
    } catch (e) {
      if (e instanceof ActionAuthError) {
        await recordAuditLog({
          actor: null,
          actor_email: null,
          action: "rewards.manage",
          resource_type: "reward",
          resource_id: input.recipientUserId ?? null,
          details: {
            recipient_user_id: input.recipientUserId,
            reward_type: input.rewardType,
            reason: "non_owner_attempt_rejected",
            cause: e.code,
          },
          result: "BLOCKED",
        });
        return {
          ok: false,
          message: "غير مصرح: إصدار المكافآت متاح لـ Owner فقط",
          error: "authorization_denied_non_owner",
          rewardId: null,
          auditId: null,
        };
      }
      throw e;
    }

    const adminUserId = actor.userId!;
    const adminEmail = actor.userEmail;

    const privileged = createServiceClient();
    const allowedTypes: RewardType[] = ["limit_boost", "trial_week", "pro_week", "upload_credits"];
    const duration = input.durationDays ?? 7;
    if (!allowedTypes.includes(input.rewardType) || !Number.isInteger(input.rewardValue) || input.rewardValue < 1 || input.rewardValue > 10000 || ((input.rewardType === "trial_week" || input.rewardType === "pro_week") && (!Number.isInteger(duration) || duration < 1 || duration > 365)) || (input.note ?? "").length > 500) {
      return { ok: false, message: "بيانات الهدية غير صالحة (القيمة 1–10,000 والمدة 1–365 يومًا)", error: "invalid_input" };
    }

    // ── Resolve recipient by canonical UUID, or resolve email server-side.
    let recipientUserId = (input.recipientUserId ?? "").trim();
    if (recipientUserId) {
      if (!isUuid(recipientUserId)) return { ok: false, message: "معرّف المستخدم ليس UUID صالحًا", error: "invalid_user_id" };
      const { data: profile } = await privileged.from("profiles").select("id").eq("id", recipientUserId).maybeSingle();
      if (!profile) recipientUserId = "";
    }
    const recipientEmail = (input.recipientEmail ?? "").trim().toLowerCase();
    if (!recipientUserId && recipientEmail) {
      // 1) profiles.email أولاً
      const { data: profileRow } = await privileged
        .from("profiles")
        .select("id")
        .eq("email", recipientEmail)
        .maybeSingle();
      recipientUserId = (profileRow as { id?: string } | null)?.id ?? "";
      // 2) fallback: auth.users عبر service_role
      if (!recipientUserId) {
        try {
          const { data } = await privileged.auth.admin.listUsers();
          recipientUserId = data.users.find((u) => (u.email ?? "").toLowerCase() === recipientEmail)?.id ?? "";
        } catch { /* يبقى فارغاً — نرجع خطأ واضح أدناه */ }
      }
    }
    if (!recipientUserId) {
      await recordAuditLog({
        actor: adminUserId,
        actor_email: adminEmail,
        action: "rewards.manage",
        resource_type: "reward",
        resource_id: recipientEmail || null,
        details: {
          recipient_email: recipientEmail || null,
          reward_type: input.rewardType,
          reason: "recipient_not_found",
        },
        result: "FAIL",
      });
      return {
        ok: false,
        message: recipientEmail
          ? `الإيميل غير موجود: ${recipientEmail}`
          : "حدد المستلم: البريد الإلكتروني أو User UUID",
        error: "recipient_not_found",
        rewardId: null,
        auditId: null,
      };
    }

    let subscriptionActivationUsed = false;
    let activationId: string | null = null;

    // ── For trial_week / pro_week: reuse subscription_activations mechanism
    // BUT audit remains rewards.manage (clear distinction from subscriptions.manage)
    if (input.rewardType === "trial_week" || input.rewardType === "pro_week") {
      const planKey = input.rewardType === "trial_week" ? "free" : "pro"; // simplified mapping
      // Look up user code (same mechanism as subscription-activate)
      const { data: userProfile } = await privileged
        .from("profiles")
        .select("id")
        .eq("id", recipientUserId)
        .maybeSingle();
      if (!userProfile) {
        await recordAuditLog({
          actor: adminUserId,
          actor_email: adminEmail,
          action: "rewards.manage",
          resource_type: "reward",
          resource_id: recipientUserId,
          details: {
            recipient_user_id: recipientUserId,
            recipient_email: recipientEmail || null,
            reward_type: input.rewardType,
            reason: "recipient_profile_not_found",
            via_subscription_activations: true,
          },
          result: "FAIL",
        });
        return { ok: false, message: "المتلقي غير موجود في قاعدة البيانات", error: "recipient_not_found", subscriptionActivationUsed: true };
      }

      // Use an active MAG code linked to this UUID; do not fabricate FK values.
      const { data: codeRow } = await privileged
        .from("user_codes")
        .select("code")
        .eq("user_id", recipientUserId)
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!codeRow?.code) {
        await recordAuditLog({ actor: adminUserId, actor_email: adminEmail, action: "rewards.manage", resource_type: "reward", resource_id: recipientUserId, details: { recipient_user_id: recipientUserId, reward_type: input.rewardType, reason: "recipient_has_no_active_user_code" }, result: "FAIL" });
        return { ok: false, message: "لا يوجد كود مستخدم نشط مرتبط بالحساب لتسجيل هدية الاشتراك", error: "user_code_required", subscriptionActivationUsed: true };
      }
      const { data: activationData, error: activationError } = await privileged
        .from("subscription_activations")
        .insert({
          user_code: codeRow.code,
          user_id: recipientUserId,
          plan_key: planKey,
          duration_days: duration,
          activated_by: adminUserId,
          note: `مكافأة (${input.rewardType}) عبر نظام Rewards — ${input.note || ""}`.trim(),
        })
        .select("id")
        .single();

      if (activationError) {
        await recordAuditLog({
          actor: adminUserId,
          actor_email: adminEmail,
          action: "rewards.manage",
          resource_type: "reward",
          resource_id: recipientUserId,
          details: {
            recipient_user_id: recipientUserId,
            recipient_email: recipientEmail || null,
            reward_type: input.rewardType,
            reason: "subscription_activation_insert_failed",
            error: activationError.message,
            via_subscription_activations: true,
          },
          result: "FAIL",
        });
        return { ok: false, message: "فشل تسجيل التفعيل: " + activationError.message, error: activationError.message, subscriptionActivationUsed: true };
      }

      activationId = (activationData as { id: string } | null)?.id || null;
      subscriptionActivationUsed = true;

      // Sync entitlements + quota so the granted plan/limits take effect immediately.
      try {
        const expiresAt = new Date(Date.now() + duration * 86400_000).toISOString();
        await privileged.from("entitlements").update({ expires_at: new Date().toISOString() }).eq("user_id", recipientUserId).eq("kind", "plan").is("expires_at", null);
        await privileged.from("entitlements").update({ expires_at: new Date().toISOString() }).eq("user_id", recipientUserId).eq("kind", "plan").gt("expires_at", new Date().toISOString());
        await privileged.from("entitlements").insert({ user_id: recipientUserId, kind: "plan", value: planKey, expires_at: expiresAt });
        await privileged.from("subscription_quotas").upsert(
          {
            user_id: recipientUserId,
            plan_key: planKey,
            messages_24h: 0,
            uploads_today: 0,
            last_reset_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );
      } catch (entErr) {
        console.warn("issueReward entitlement/quota sync failed:", entErr);
      }
    }

    // ── Insert into rewards_issued (always, for all reward types)
    const { data: rewardData, error: rewardError } = await privileged
      .from("rewards_issued")
      .insert({
        recipient_user_id: recipientUserId,
        reward_type: input.rewardType,
        reward_value: input.rewardValue,
        duration_days: (input.rewardType === "trial_week" || input.rewardType === "pro_week") ? duration : null,
        issued_by: adminUserId,
        note: input.note ? `مكافأة (${input.rewardType}) — ${input.note}` : `مكافأة (${input.rewardType})`,
      })
      .select("id")
      .single();

    if (rewardError) {
      await recordAuditLog({
        actor: adminUserId,
        actor_email: adminEmail,
        action: "rewards.manage",
        resource_type: "reward",
        resource_id: recipientUserId,
        details: {
          recipient_user_id: recipientUserId,
          recipient_email: recipientEmail || null,
          reward_type: input.rewardType,
          reason: "rewards_issued_insert_failed",
          error: rewardError.message,
          via_subscription_activations: subscriptionActivationUsed,
        },
        result: "FAIL",
      });
      return { ok: false, message: "فشل تسجيل المكافأة: " + rewardError.message, error: rewardError.message, subscriptionActivationUsed };
    }

    const rewardId = (rewardData as { id: string } | null)?.id || null;

    // ── Audit PASS — ALWAYS rewards.manage (NEVER subscriptions.manage)
    // Details clearly distinguish subscription reuse when applicable.
    const auditResult = await recordAuditLog({
      actor: adminUserId,
      actor_email: adminEmail,
      action: "rewards.manage",
      resource_type: "reward",
      resource_id: recipientUserId,
      details: {
        recipient_user_id: recipientUserId,
        recipient_email: recipientEmail || null,
        reward_type: input.rewardType,
        reward_value: input.rewardValue,
        duration_days: (input.rewardType === "trial_week" || input.rewardType === "pro_week") ? duration : null,
        note: input.note || "",
        subscription_activation_reused: subscriptionActivationUsed,
        subscription_activation_id: activationId,
        reward_record_id: rewardId,
        distinction: "This is a REWARD operation (rewards.manage), not a direct subscription activation (subscriptions.manage). Audit distinguishes clearly even when subscription_activations mechanism is reused.",
      },
      result: "PASS",
    });

    return {
      ok: true,
      message: `تم إصدار مكافأة ${input.rewardType} للمستخدم ${recipientEmail || recipientUserId.slice(0, 8)}... (Audit: ${auditResult.id || "none"})`,
      rewardId,
      auditId: auditResult.id,
      subscriptionActivationUsed,
    };
  } catch (e: unknown) {
    return {
      ok: false,
      message: "خطأ غير متوقع أثناء إصدار المكافأة",
      error: e instanceof Error ? e.message || String(e) : String(e),
      rewardId: null,
      auditId: null,
    };
  }
}
