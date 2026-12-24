import { createServiceClient } from "@/lib/supabase/admin";

/* ==========================================================================
   📊 logGrowthEvent — تسجيل حدث نمو من السيرفر (server-side)

   نفس قائمة الأحداث اللي في /api/growth/track — دي النسخة اللي بناديها
   جوّه راوتات السيرفر على طول (رفع ملف مثلًا) من غير نداء HTTP إضافي.
   أي فشل بيتسجّل في الكونسول ومش بيكسر الراوت الأصلي أبدًا.
   ========================================================================== */

export type GrowthEventName =
  | "landing_cta"
  | "demo_started"
  | "signup_completed"
  | "file_uploaded"
  | "whiteboard_generated"
  | "whiteboard_shared"
  | "whiteboard_downloaded"
  | "quiz_completed";

const ALLOWED_EVENTS = new Set<string>([
  "landing_cta",
  "demo_started",
  "signup_completed",
  "file_uploaded",
  "whiteboard_generated",
  "whiteboard_shared",
  "whiteboard_downloaded",
  "quiz_completed",
]);

export type GrowthProps = Record<string, string | number | boolean>;

export async function logGrowthEvent(
  event: GrowthEventName,
  opts?: { userId?: string | null; props?: GrowthProps }
): Promise<void> {
  if (!ALLOWED_EVENTS.has(event)) return;
  try {
    const admin = createServiceClient();
    const { error } = await admin.from("growth_events").insert({
      event,
      props: opts?.props ?? {},
      user_id: opts?.userId ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[growth] event insert failed:", err instanceof Error ? err.message : err);
  }
}
