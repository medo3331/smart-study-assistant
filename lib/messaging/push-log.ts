// ===========================================================================
// سجل منع تكرار إشعارات الصلاة (server-side، service-role فقط).
// • isPrayerKeySent: هل المفتاح اتسجل خلال آخر graceMs؟ (العميل بيسجل قبل
//   الـ cron فالسيرفر يتخطى — والعكس صحيح).
// • markPrayerKeySent: تسجيل المفتاح (insert on conflict do nothing).
// • prunePushLog: تنظيف السجلات الأقدم من يومين — بينادي عليه الـ cron.
// ===========================================================================

/** نافذة المنع — أقل من فترة تشغيل cron (دقيقة) بمساحة أمان. */
export const PUSH_DEDUPE_GRACE_MS = 4 * 60 * 1000;

async function serviceClient() {
  const { createServiceClient } = await import("@/lib/supabase/admin");
  return createServiceClient();
}

export async function isPrayerKeySent(
  userId: string,
  dedupeKey: string,
  graceMs: number = PUSH_DEDUPE_GRACE_MS,
): Promise<boolean> {
  try {
    const service = await serviceClient();
    const since = new Date(Date.now() - graceMs).toISOString();
    const { data, error } = await service
      .from("push_notification_log")
      .select("dedupe_key")
      .eq("user_id", userId)
      .eq("dedupe_key", dedupeKey)
      .gte("sent_at", since)
      .limit(1);
    if (error) return false; // فشل القراءة ≠ منع الإرسال — التكرار أفضل من الصمت
    return (data?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function markPrayerKeySent(userId: string, dedupeKey: string): Promise<void> {
  try {
    const service = await serviceClient();
    await service
      .from("push_notification_log")
      .upsert({ user_id: userId, dedupe_key: dedupeKey }, { onConflict: "user_id,dedupe_key" });
  } catch {
    /* تسجيل فاشل = ممكن تكرار لاحقًا — مقبول */
  }
}

/** حذف سجلات أقدم من يومين — عشان الجدول ميكبرش. */
export async function prunePushLog(): Promise<void> {
  try {
    const service = await serviceClient();
    const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    await service.from("push_notification_log").delete().lt("sent_at", cutoff);
  } catch {
    /* تجاهل */
  }
}
