/**
 * 🧹 Phase 0.5c — تنظيف وإعادة محاولة مرفقات الشات (sweep يومي)
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد (تصميم 0.5 §3):
 *   · تنظيف TTL: الروابط المنتهية تُحذف، وملفات الشات الأصلية (origin='chat')
 *     المنتهية تُحذف من Storage وfiles. **المستند والفهرس يعيشان** — الرابط
 *     فقط هو ما ينتهي (شرط 1: عدم فقدان الملفات — إعادة الرفع تعيد الربط
 *     بدون إعادة فهرسة عبر checksum dedupe).
 *   · إعادة الإطلاق: مرفقات processing/failed بمحاولات متبقية ⇒ dispatch
 *     داخلي موقّع إلى attachments/process — ننتظر **الإرسال** فقط (2.5s)
 *     لا الاكتمال، لأن المعالجة لها ميزانية 300s مستقلة داخل الendpoint.
 *   · المعلّق فوق 24 ساعة بحالة processing ⇒ failed + محاولة (سقف 3) —
 *     حتى لا يبقى عالقًا للأبد.
 *   · كل شيء idempotent ودفعات محدودة (حدود cron الـ60s).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export interface SweepResult {
  linksDeleted: number;
  filesDeleted: number;
  storageFailures: number;
  redispatched: number;
  retriesDispatched: number;
  stuckMarkedFailed: number;
  errors: string[];
}

/** المهلة قبل اعتبار processing عالقًا يحتاج إعادة إطلاق. */
const STUCK_AFTER_MINUTES = 30;
/** المعلّق القديم جدًا يُوسم failed حتى يستوفي السقف ويتوقف. */
const STUCK_HARD_AFTER_HOURS = 24;
/** حدود الدفعات — نحترم ميزانية cron الـ60s. */
const MAX_LINKS_BATCH = 200;
const MAX_FILES_BATCH = 100;
const MAX_REDISPATCH = 10;

/** حذف روابط المرفقات المنتهية — المستند والفهرس يبقيان (الرابط فقط ينتهي). */
async function sweepExpiredLinks(supabase: SupabaseClient, result: SweepResult): Promise<void> {
  try {
    const { data, error } = await supabase
      .from("conversation_attachments")
      .delete()
      .lt("expires_at", new Date().toISOString())
      .select("id");
    if (error) {
      result.errors.push(`expired_links: ${error.message}`);
      return;
    }
    result.linksDeleted = data?.length ?? 0;
  } catch (e) {
    result.errors.push(`expired_links: ${(e as Error)?.message ?? "exception"}`);
  }
}

/** حذف ملفات الشات المنتهية من Storage ثم من files (origin='chat' فقط). */
async function sweepExpiredChatFiles(supabase: SupabaseClient, result: SweepResult): Promise<void> {
  try {
    const { data, error } = await supabase
      .from("files")
      .select("id, storage_path")
      .eq("origin", "chat")
      .lt("expires_at", new Date().toISOString())
      .limit(MAX_FILES_BATCH);
    if (error) {
      result.errors.push(`expired_files: ${error.message}`);
      return;
    }
    const rows = (data ?? []) as Array<{ id: string; storage_path: string | null }>;
    if (rows.length === 0) return;

    // حذف كائنات Storage — فشل حذف كائن لا يمنع حذف الصف (الكائن يتيم، لا وصول له).
    const paths = rows.map((r) => r.storage_path).filter((p): p is string => !!p);
    if (paths.length > 0) {
      const { error: storageError } = await supabase.storage.from("study-files").remove(paths);
      if (storageError) {
        result.storageFailures = paths.length;
        result.errors.push(`storage_remove: ${storageError.message}`);
      }
    }
    const { error: deleteError } = await supabase
      .from("files")
      .delete()
      .in(
        "id",
        rows.map((r) => r.id),
      );
    if (deleteError) {
      result.errors.push(`files_delete: ${deleteError.message}`);
      return;
    }
    result.filesDeleted = rows.length;
  } catch (e) {
    result.errors.push(`expired_files: ${(e as Error)?.message ?? "exception"}`);
  }
}

export interface RedispatchTarget {
  id: string;
  status: string;
  updated_at: string | null;
}

/**
 * إعادة إطلاق المرفقات المتعطلة — dispatch موقّع، ننتظر الإرسال لا الاكتمال.
 * `dispatch` تُحقن (نفس توقيع dispatchAttachmentProcess) لقابلية الاختبار.
 */
export async function redispatchStuckAttachments(
  supabase: SupabaseClient,
  dispatch: (attachmentId: string) => Promise<boolean>,
  result: SweepResult,
): Promise<void> {
  try {
    const stuckIso = new Date(Date.now() - STUCK_AFTER_MINUTES * 60 * 1000).toISOString();
    const hardIso = new Date(Date.now() - STUCK_HARD_AFTER_HOURS * 3600 * 1000).toISOString();

    // المعلّق القديم جدًا (processing > 24h) ⇒ failed + محاولة — حتى لا يبقى للأبد.
    try {
      const { data, error } = await supabase
        .from("conversation_attachments")
        .update({ status: "failed" })
        .eq("status", "processing")
        .lt("updated_at", hardIso)
        .select("id");
      if (!error && data) result.stuckMarkedFailed = data.length;
    } catch {
      // عمود updated_at قد لا يكون موجودًا بعد — سقوط رقيق.
    }

    // مرشحو الإعادة: processing عالق أو failed — بمحاولات متبقية.
    const { data, error } = await supabase
      .from("conversation_attachments")
      .select("id, status, updated_at")
      .in("status", ["processing", "failed"])
      .lt("ingest_attempts", 3)
      .order("updated_at", { ascending: true })
      .limit(MAX_REDISPATCH);
    if (error) {
      result.errors.push(`redispatch_select: ${error.message}`);
      return;
    }
    const targets = ((data ?? []) as RedispatchTarget[]).filter((t) => {
      if (t.status !== "processing") return true;
      // processing حديث (< 30 دقيقة) — المعالجة قد تكون شغّالة فعلًا.
      if (!t.updated_at) return true;
      return new Date(t.updated_at).getTime() < new Date(stuckIso).getTime();
    });
    for (const target of targets) {
      const dispatched = await dispatch(target.id);
      if (dispatched) result.redispatched++;
    }
  } catch (e) {
    result.errors.push(`redispatch: ${(e as Error)?.message ?? "exception"}`);
  }
}

/**
 * إعادة محاولة المرفقات الجزئية (partial) ذات صفحات غير مقروءة — استرداد OCR
 * الموجّه (شرط 4). dispatch بنداء retry — نطاق توكن مستقل عن المعالجة الأولية.
 * دفعة صغيرة (3): الاسترداد أثقل من إعادة الإطلاق العادية، والحد اليومي كافٍ
 * لاسترداد صفحات أي ملف عبر عدة دورات cron.
 */
export async function redispatchPartialRetries(
  supabase: SupabaseClient,
  dispatch: (attachmentId: string) => Promise<boolean>,
  result: SweepResult,
): Promise<void> {
  try {
    const { data, error } = await supabase
      .from("conversation_attachments")
      .select("id, status, unread_pages")
      .eq("status", "partial")
      .lt("ingest_attempts", 3)
      .order("updated_at", { ascending: true })
      .limit(MAX_REDISPATCH);
    if (error) {
      result.errors.push(`partial_retry_select: ${error.message}`);
      return;
    }
    // فلتر الصفحات المتعذرة في JS — unread_pages متغير مصفوفة ولا قيمة مقارنة SQL موثوقة له.
    const targets = ((data ?? []) as Array<{ id: string; status: string; unread_pages: unknown }>)
      .filter((r) => Array.isArray(r.unread_pages) && r.unread_pages.length > 0)
      .slice(0, 3);
    for (const target of targets) {
      const dispatched = await dispatch(target.id);
      if (dispatched) result.retriesDispatched++;
    }
  } catch (e) {
    result.errors.push(`partial_retry: ${(e as Error)?.message ?? "exception"}`);
  }
}

/** التنظيف الكامل — يُستدعى من daily-maintenance. */
export async function sweepChatAttachments(
  supabase: SupabaseClient,
  dispatch: (attachmentId: string, retry?: boolean) => Promise<boolean>,
): Promise<SweepResult> {
  const result: SweepResult = {
    linksDeleted: 0,
    filesDeleted: 0,
    storageFailures: 0,
    redispatched: 0,
    retriesDispatched: 0,
    stuckMarkedFailed: 0,
    errors: [],
  };
  await sweepExpiredLinks(supabase, result);
  await sweepExpiredChatFiles(supabase, result);
  await redispatchStuckAttachments(supabase, dispatch, result);
  await redispatchPartialRetries(supabase, (id) => dispatch(id, true), result);
  return result;
}
