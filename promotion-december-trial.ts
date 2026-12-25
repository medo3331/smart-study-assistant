/**
 * December Trial Promotion - automatic 1-week pro plan + 300 credits
 * 
 * For users who registered during December (last month).
 * Automatically activates pro plan for 1 week and adds 300 credits.
 */

import { createServiceClient } from "@/lib/supabase/admin";
import { supabase } from "@/supabase/client";
import type { Database } from "@/types/database.types";

type PromoResult = {
  success: boolean;
  userId: string;
  message: string;
  error?: string;
};

/**
 * Check if user registered within the last month (December)
 */
async function isRecentRegistration(userId: string, months: number = 1): Promise<boolean> {
  try {
    // Check profiles creation date
    const { data: userData, error } = await supabase
      .from("profiles")
      .select("created_at")
      .eq("id", userId)
      .single();

    if (error || !userData?.created_at) return false;

    const createdAt = new Date(userData.created_at);
    const now = new Date();
    const diffMonths = 
      (now.getFullYear() - createdAt.getFullYear()) * 12 + 
      (now.getMonth() - createdAt.getMonth());

    return diffMonths <= months;
  } catch {
    return false;
  }
}

/**
 * Activate December trial promotion for a user
 * - Adds 300 credits
 * - Activates pro plan for 1 week (7 days)
 */
export async function activateDecemberTrial(userId: string): Promise<PromoResult> {
  // Check if user registered recently
  const recent = await isRecentRegistration(userId, 1);
  if (!recent) {
    return {
      success: false,
      userId,
      message: "هذه العرض مخصص للمستخدمين الذين سجلوا خلال الشهر الماضي فقط.",
    };
  }

  const supabase = createServiceClient();
  const now = new Date();
  const trialEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7 days

  try {
    // 1. Add 300 credits grant
    const { error: grantError } = await supabase
      .from("credit_grants")
      .insert({
        user_id: userId,
        amount: 300,
        consumed: 0,
        remaining: 300,
        source: "december_trial",
        grant_ref: `dec_trial_${userId}_${Date.now()}`,
        expires_at: trialEnd.toISOString(),
        notes: "December trial promotion - 1 week pro plan + 300 credits",
      });

    if (grantError) throw grantError;

    // 2. Activate pro plan for 1 week in entitlements
    const { error: entitlementError } = await supabase
      .from("entitlements")
      .upsert(
        {
          user_id: userId,
          kind: "plan",
          metadata: {
            plan_key: "pro",
            trial: true,
            activation_id: `dec_trial_${userId}_${Date.now()}`,
            period: "weekly",
            started_at: now.toISOString(),
            expires_at: trialEnd.toISOString(),
          },
        },
        {
          onConflict: "user_id,kind,metadata->>activation_id",
        }
      );

    if (entitlementError) throw entitlementError;

    // 3. Also update subscription_activations
    const { error: activationError } = await supabase
      .from("subscription_activations")
      .upsert(
        {
          user_id: userId,
          plan_key: "pro",
          duration_days: 7,
          created_at: now.toISOString(),
          note: "December trial promotion",
        },
        {
          onConflict: "user_id,plan_key",
        }
      );

    if (activationError) throw activationError;

    return {
      success: true,
      userId,
      message: "تم تفعيل عرض التجربة المجانية - أسبوع برو + 300 كريديت!",
    };
  } catch (error: any) {
    console.error("December trial promotion error:", error);
    return {
      success: false,
      userId,
      message: "حدث خطأ أثناء تفعيل العرض، حاول مرة أخرى.",
      error: error.message,
    };
  }
}

/**
 * Admin endpoint: Process all eligible users for December trial
 * Should be run as a cron job or admin task
 */
export async function processDecemberTrialBatch(): Promise<{
  processed: number;
  success: number;
  failed: number;
  errors: Array<{ userId: string; error: string }>;
}> {
  // Get all users from profiles
  const { data: users, error } = await supabase
    .from("profiles")
    .select("id")
    .limit(200); // Process in batches

  if (error) {
    return { processed: 0, success: 0, failed: 0, errors: [{ userId: "unknown", error: error.message }] };
  }

  const results = {
    processed: 0,
    success: 0,
    failed: 0,
    errors: [] as Array<{ userId: string; error: string }>,
  };

  for (const user of (users ?? [])) {
    results.processed += 1;
    const result = await activateDecemberTrial(user.id);

    if (result.success) {
      results.success += 1;
    } else {
      results.failed += 1;
      results.errors.push({ userId: user.id, error: result.message });
    }
  }

  return results;
}