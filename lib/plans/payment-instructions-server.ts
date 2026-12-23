/**
 * قراءة بيانات التحويل من `app_settings` / البيئة — سيرفر فقط.
 * (الأنواع والبناء النقي في payment-instructions.ts عشان الكلاينت يستوردها.)
 */

import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  buildPaymentInstructions,
  PAYMENT_SETTING_KEYS,
  type PaymentInstructions,
} from "@/lib/plans/payment-instructions";

/** القراءة الفعلية — بتفشل بأمان: أي خطأ ⇒ تعليمات فاضية (بدون أرقام مخترعة). */
export async function loadPaymentInstructions(): Promise<PaymentInstructions> {
  const env = process.env as Record<string, string | undefined>;
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("app_settings")
      .select("key, value")
      .in("key", Object.values(PAYMENT_SETTING_KEYS));
    const settings: Record<string, string> = {};
    for (const row of (data ?? []) as Array<{ key?: string | null; value?: string | null }>) {
      if (row.key && typeof row.value === "string") settings[row.key] = row.value;
    }
    return buildPaymentInstructions({ settings, env });
  } catch {
    return buildPaymentInstructions({ env });
  }
}
