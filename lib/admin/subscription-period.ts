import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * فترة اشتراك مشتقة من المدة — نفس قاعدة plan_prices.duration_days:
 * 7 أيام → weekly، أي مدة أطول → monthly. المنحة الأسبوعية/الشهرية
 * (grant_monthly_credits) تقرأ period من entitlements.metadata.
 */
export function periodFromDurationDays(durationDays: number): "weekly" | "monthly" {
  return durationDays <= 7 ? "weekly" : "monthly";
}

/**
 * ختم period في metadata الاشتراك المفعّل حديثًا (بمطابقة activation_id)
 * — بدون نجاحه، المنحة الأسبوعية للفترة الشهرية بسعر خاطئ.
 * لا يفشل التفعيل لو الختم فشل — القيمة الافتراضية weekly تبقى مطبقة.
 */
export async function stampSubscriptionPeriod(
  db: SupabaseClient,
  userId: string,
  activationId: string,
  durationDays: number,
): Promise<boolean> {
  try {
    const { data } = await db
      .from("entitlements")
      .select("id, metadata")
      .eq("user_id", userId)
      .eq("kind", "plan")
      .eq("metadata->>activation_id", activationId)
      .maybeSingle();
    if (!data?.id) return false;
    const meta = (data.metadata && typeof data.metadata === "object" ? data.metadata : {}) as Record<string, unknown>;
    if (meta.period === "weekly" || meta.period === "monthly") return true;
    const { error } = await db
      .from("entitlements")
      .update({ metadata: { ...meta, period: periodFromDurationDays(durationDays) } })
      .eq("id", data.id);
    return !error;
  } catch {
    return false;
  }
}
