/**
 * 📎 سجل مرفقات المحادثات — Phase 0.5a
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد المعماري (Phase 0.5 Final Design):
 *   · كل مرفق شات يُربط بـ (user_id, conversation_id, document/material/file)
 *     — لا بمجرد اسم الملف.
 *   · dedupe بالـchecksum داخل المحادثة: نفس الملف مرتين = ربط واحد +
 *     تحديث last_used_at — صفر إعادة معالجة (شرط 5: منع التضخم).
 *   · عزل: كل قراءة دائمًا بـ user_id + conversation_id (RLS owner + فلتر صريح
 *     في الكود — RLS ليس تصميمًا وحده).
 *   · fail-soft: غياب جدول الـmigration (42P01/PGRST205) لا يكسر الشات أبدًا.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { computeChecksum } from "@/lib/ai/ingest/document-pipeline";

/** TTL افتراضي لملفات الشات — قابل للضبط من app_settings في Phase 0.5c. */
export const CHAT_ATTACHMENT_TTL_DAYS = 30;

/** سقف إعادة محاولة الفهرسة عبر الـsweep اليومي (يُستهلك في 0.5b/0.5c). */
export const MAX_INGEST_ATTEMPTS = 3;

export interface AttachmentRegistrationInput {
  userId: string;
  conversationId: string;
  originalName: string;
  fileType: string | null;
  fileSize: number | null;
  /** sha-256 لبايتات الملف — يمنع إعادة معالجة نفس المحتوى. */
  checksum?: string | null;
  materialId?: string | null;
  fileId?: string | null;
  documentId?: string | null;
  /** ملخص سريع من الاستخراج (fast path 0.5b) — يظهر قبل اكتمال الفهرسة. */
  brief?: string | null;
  /**
   * 🗃️ P-Cache — النص المستخرج الكامل للملف. بيتخزن مرة واحدة، ومرات
   * الجاية على نفس الملف (نفس checksum) بيتاخد من الكاش بدل إعادة الفحص.
   */
  extractedText?: string | null;
  status?: "processing" | "ready" | "partial" | "failed";
}

export type AttachmentRegistrationResult =
  | { ok: true; id: string; deduped: boolean }
  | { ok: false; reason: string };

/** حساب checksum لبايتات الملف — غلاف رقيق فوق computeChecksum الموجودة. */
export function attachmentChecksum(bytes: Uint8Array): string {
  return computeChecksum(bytes);
}

/**
 * تسجيل مرفق في محادثة — مع dedupe بالـchecksum داخل نفس المحادثة.
 * فشلها غير مانع أبدًا (best-effort — نفس سياسة saveTurn).
 */
export async function registerConversationAttachment(
  supabase: SupabaseClient,
  input: AttachmentRegistrationInput,
): Promise<AttachmentRegistrationResult> {
  if (!input.userId || !input.conversationId || !input.originalName) {
    return { ok: false, reason: "missing required fields" };
  }

  const now = new Date().toISOString();

  // ١) dedupe داخل المحادثة: نفس الـchecksum ⇒ ربط موجود، نمدد عمره فقط.
  if (input.checksum) {
    try {
      const { data: existing } = await supabase
        .from("conversation_attachments")
        .select("id")
        .eq("user_id", input.userId)
        .eq("conversation_id", input.conversationId)
        .eq("checksum", input.checksum)
        .maybeSingle();
      if (existing?.id) {
        // 🗃️ P-Cache — لو الصف الموجود لسه من غير نص مستخرج والنص متاح
        //    دلوقتي، نكمله (backfill) عشان المرات الجاية تاخد الكاش.
        if (input.extractedText) {
          try {
            await supabase
              .from("conversation_attachments")
              .update({ last_used_at: now, extracted_text: input.extractedText })
              .eq("id", existing.id)
              .eq("user_id", input.userId)
              .is("extracted_text", null);
          } catch { /* best-effort — الدمج يكمل */ }
        } else {
          const { error: touchError } = await supabase
            .from("conversation_attachments")
            .update({ last_used_at: now })
            .eq("id", existing.id)
            .eq("user_id", input.userId);
          if (touchError) return { ok: false, reason: touchError.message };
        }
        return { ok: true, id: existing.id, deduped: true };
      }
    } catch (e) {
      // فشل الـdedupe لا يمنع التسجيل — نكمل للإدراج.
      console.warn("[attachments] dedupe lookup failed (non-blocking):", e instanceof Error ? e.message : String(e));
    }
  }

  // ٢) الإدراج — TTL افتراضي لملفات الشات (origin يُشتق: الشات دايمًا 'chat').
  const expiresAt = new Date(Date.now() + CHAT_ATTACHMENT_TTL_DAYS * 24 * 3600 * 1000).toISOString();
  try {
    const { data, error } = await supabase
      .from("conversation_attachments")
      .insert({
        user_id: input.userId,
        conversation_id: input.conversationId,
        original_name: input.originalName,
        file_type: input.fileType,
        file_size: input.fileSize,
        checksum: input.checksum ?? null,
        material_id: input.materialId ?? null,
        file_id: input.fileId ?? null,
        document_id: input.documentId ?? null,
        status: input.status ?? "processing",
        brief: input.brief ?? null,
        extracted_text: input.extractedText ?? null,
        expires_at: expiresAt,
        last_used_at: now,
      })
      .select("id")
      .single();
    if (error) return { ok: false, reason: error.message };
    return { ok: true, id: String(data?.id ?? ""), deduped: false };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** غلاف شامل: checksum + تسجيل في نداء واحد لمسار الشات. */
export async function registerAttachmentFromBytes(
  supabase: SupabaseClient,
  input: Omit<AttachmentRegistrationInput, "checksum"> & { bytes: Uint8Array },
): Promise<AttachmentRegistrationResult> {
  let checksum: string | null = null;
  try {
    checksum = attachmentChecksum(input.bytes);
  } catch {
    checksum = null; // فشل الـhash لا يمنع التسجيل — dedupe يفقد فقط.
  }
  return registerConversationAttachment(supabase, { ...input, checksum });
}

export interface ConversationAttachmentRow {
  id: string;
  original_name: string;
  file_type: string | null;
  status: string;
  brief: string | null;
  unread_pages: number[];
  document_id: string | null;
  material_id: string | null;
  created_at: string;
  last_used_at: string;
}

/**
 * مرفقات محادثة — **العزل الحاسم**: user_id + conversation_id معًا دائمًا.
 * ملفات محادثة أخرى مستحيلة النتيجة مهما كان معرف المحادثة الوارد.
 */
export async function getConversationAttachments(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<ConversationAttachmentRow[]> {
  if (!userId || !conversationId) return [];
  try {
    const { data, error } = await supabase
      .from("conversation_attachments")
      .select(
        "id, original_name, file_type, status, brief, unread_pages, document_id, material_id, created_at, last_used_at",
      )
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });
    if (error) return [];
    return (data ?? []) as ConversationAttachmentRow[];
  } catch {
    return [];
  }
}

/**
 * 🗃️ P-Cache — البحث عن نص مستخرج سابق لنفس الملف (نفس checksum) لأجل
 * نفس المستخدم. النجاح ⇒ الشات يبدأ من الكاش فورًا بدل إعادة OCR/رؤية
 * الملف كله (ثواني + كوتة). fail-open: أي فشل ⇒ null ويُعاد الفحص كالعادة.
 */
export async function lookupExtractedTextCache(
  supabase: SupabaseClient,
  userId: string,
  checksum: string,
  /** أقل طول يُعتبر نصًا صالحًا للكاش — أقصر من كده نفضّل فحصًا جديدًا. */
  minChars = 200,
): Promise<string | null> {
  if (!userId || !checksum) return null;
  try {
    const { data } = await supabase
      .from("conversation_attachments")
      .select("extracted_text")
      .eq("user_id", userId)
      .eq("checksum", checksum)
      .not("extracted_text", "is", null)
      .order("created_at", { ascending: false })
      .limit(1);
    const text = (data as Array<{ extracted_text: string | null }> | null)?.[0]?.extracted_text ?? null;
    if (!text || text.trim().length < minChars) return null;
    return text;
  } catch {
    return null;
  }
}

/** تحديث حالة المعالجة بعد الـingest (يُستخدم في 0.5b/c — جاهز هنا للعقد). */export async function updateAttachmentStatus(
  supabase: SupabaseClient,
  userId: string,
  attachmentId: string,
  patch: {
    status?: "processing" | "ready" | "partial" | "failed";
    documentId?: string | null;
    brief?: string | null;
    unreadPages?: number[];
    incrementAttempts?: boolean;
  },
): Promise<boolean> {
  if (!userId || !attachmentId) return false;
  const row: Record<string, unknown> = {};
  if (patch.status) row.status = patch.status;
  if (patch.documentId !== undefined) row.document_id = patch.documentId;
  if (patch.brief !== undefined) row.brief = patch.brief;
  if (patch.unreadPages) row.unread_pages = patch.unreadPages;
  if (patch.incrementAttempts) {
    // قراءة ثم كتابة بفلتر المالك — بدل RPC (يُستبدل بـRPC ذري في 0.5c لو لزم).
    try {
      const { data: current } = await supabase
        .from("conversation_attachments")
        .select("ingest_attempts")
        .eq("id", attachmentId)
        .eq("user_id", userId)
        .maybeSingle();
      row.ingest_attempts = Math.min(MAX_INGEST_ATTEMPTS, Number(current?.ingest_attempts ?? 0) + 1);
    } catch {
      return false;
    }
  }
  if (Object.keys(row).length === 0) return false;
  try {
    const { error } = await supabase
      .from("conversation_attachments")
      .update(row)
      .eq("id", attachmentId)
      .eq("user_id", userId);
    return !error;
  } catch {
    return false;
  }
}
