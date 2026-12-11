/**
 * 🗂️ ذاكرة المرفقات عبر الجلسات — ربط ملف سبق فهرسته بمحادثة جديدة
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد (تصميم 0.5 — شرط 5 «منع التضخم»):
 *   · ملف مفهرس سابقًا = مستند واحد + فهرس واحد. ربطه بمحادثة جديدة =
 *     صف رابط رخيص في conversation_attachments — **صفر إعادة رفع،
 *     صفر إعادة استخراج، صفر إعادة embeddings**.
 *   · القائمة «من ملفاتي»: مرفقات المستخدم المفهرسة، مميّزة بالـchecksum
 *     (نفس المحتوى باسم مختلف = صف واحد) — الأحدث استخدامًا أولًا.
 *   · العزل: كل استعلام بـuser_id (RLS) — الملكية تتحقق سيرفر-سايد
 *     في كل خطوة، ومعرف من العميل لا يمنح أي وصول لملف غيره.
 *   · fail-soft: فشل القراءة/الربط لا يكسر الشات.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export interface LibraryAttachment {
  documentId: string;
  originalName: string;
  fileType: string | null;
  status: string;
  lastUsedAt: string;
}

/**
 * ملفات المستخدم المفهرسة سابقًا — مميزة بالـchecksum، الأحدث استخدامًا.
 * المستند بلا checksum (قديم) يُدرج أيضًا (dedupe بالـdocument_id).
 */
export async function listPreviousAttachments(
  supabase: SupabaseClient,
  userId: string,
  limit = 20,
): Promise<LibraryAttachment[]> {
  if (!userId) return [];
  try {
    const { data, error } = await supabase
      .from("conversation_attachments")
      .select(
        "document_id, original_name, file_type, status, checksum, last_used_at, document:documents(status)",
      )
      .eq("user_id", userId)
      .not("document_id", "is", null)
      .order("last_used_at", { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data)) return [];

    // تفضيل الحالة الحقيقية من documents (المصدر الموثوق للفهرسة).
    const seenChecksum = new Set<string>();
    const seenDocument = new Set<string>();
    const result: LibraryAttachment[] = [];
    for (const row of data as Array<Record<string, unknown>>) {
      const documentId = String(row.document_id ?? "");
      if (!documentId || seenDocument.has(documentId)) continue;
      const checksum = typeof row.checksum === "string" ? row.checksum : null;
      if (checksum && seenChecksum.has(checksum)) continue;
      if (checksum) seenChecksum.add(checksum);
      seenDocument.add(documentId);
      const docStatus = (row.document as { status?: string } | null)?.status;
      result.push({
        documentId,
        originalName: String(row.original_name ?? "ملف"),
        fileType: (row.file_type as string | null) ?? null,
        status: typeof docStatus === "string" ? docStatus : String(row.status ?? "ready"),
        lastUsedAt: String(row.last_used_at ?? ""),
      });
      if (result.length >= limit) break;
    }
    return result;
  } catch {
    return []; // fail-soft — الجدول/الأعمدة غايبة ⇒ قائمة فاضية.
  }
}

export type LinkResult =
  | { ok: true; attachmentId: string; status: string; originalName: string }
  | { ok: false; reason: string };

/**
 * ربط مستند مفهرس سابقًا بمحادثة — بدون أي معالجة.
 * الملكية تتحقق مرتين: المستند (documents.user_id) والمحادثة
 * (chat_conversations.user_id) — عبر عميل RLS للمستخدم نفسه.
 */
export async function linkPreviousAttachment(
  supabase: SupabaseClient,
  input: { userId: string; conversationId: string; documentId: string },
): Promise<LinkResult> {
  const { userId, conversationId, documentId } = input;
  if (!userId || !conversationId || !documentId) {
    return { ok: false, reason: "بيانات ناقصة." };
  }
  try {
    // ١) المستند موجود وملكه؟
    const { data: doc, error: docError } = await supabase
      .from("documents")
      .select("id, title, status, unread_pages, checksum")
      .eq("id", documentId)
      .eq("user_id", userId)
      .maybeSingle();
    if (docError || !doc) return { ok: false, reason: "الملف غير موجود في مكتبتك." };
    const docRow = doc as Record<string, unknown>;

    // ٢) المحادثة ملكه؟
    const { data: conv, error: convError } = await supabase
      .from("chat_conversations")
      .select("id")
      .eq("id", conversationId)
      .eq("user_id", userId)
      .maybeSingle();
    if (convError || !conv) return { ok: false, reason: "المحادثة غير موجودة." };

    // ٣) dedupe داخل المحادثة: نفس المستند مرتين ⇒ لمسة last_used_at فقط.
    const { data: existing, error: existingError } = await supabase
      .from("conversation_attachments")
      .select("id")
      .eq("user_id", userId)
      .eq("conversation_id", conversationId)
      .eq("document_id", documentId)
      .maybeSingle();
    if (!existingError && existing?.id) {
      try {
        await supabase
          .from("conversation_attachments")
          .update({ last_used_at: new Date().toISOString() })
          .eq("id", String(existing.id))
          .eq("user_id", userId);
      } catch {
        // اللمسة best-effort — الربط قائم أصلًا.
      }
      return { ok: true, attachmentId: String(existing.id), status: String(docRow.status ?? "ready"), originalName: String(docRow.title ?? "ملف") };
    }

    // ٤) الإدراج — بلا file_id (الملف الأصلي مرتبط بالمحادثة القديمة)،
    //    والحالة من documents (المصدر الموثوق). الفهرس جاهز أصلًا.
    const status = String(docRow.status ?? "ready");
    const unread = Array.isArray(docRow.unread_pages) ? (docRow.unread_pages as number[]) : [];
    const { data: inserted, error: insertError } = await supabase
      .from("conversation_attachments")
      .insert({
        user_id: userId,
        conversation_id: conversationId,
        document_id: documentId,
        original_name: String(docRow.title ?? "ملف"),
        checksum: (docRow.checksum as string | null) ?? null,
        status: unread.length > 0 && status === "ready" ? "partial" : status,
        unread_pages: unread,
        expires_at: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
        last_used_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (insertError || !inserted) {
      return { ok: false, reason: insertError?.message ?? "فشل الربط." };
    }
    return {
      ok: true,
      attachmentId: String((inserted as { id: string }).id),
      status: unread.length > 0 && status === "ready" ? "partial" : status,
      originalName: String(docRow.title ?? "ملف"),
    };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message.slice(0, 200) : "خطأ غير متوقع." };
  }
}
