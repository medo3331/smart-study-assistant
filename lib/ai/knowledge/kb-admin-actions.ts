// lib/ai/knowledge/kb-admin-actions.ts
//
// Phase 5 — Knowledge Intelligence: إجراءات المراجعة الإدارية (server-side).
//
// هذه الطبقة هي **المسار الوحيد** الذي يغيّر حالة عنصر معرفة خارج draft.
// كل الكتابة هنا عبر service role (bypasses RLS) — لا يوجد أي مسار كتابة
// للعملاء على إطلاقًا (RLS في db/161-phase5-knowledge-intelligence.sql
// بلا أي سياسة كتابة). المتصل بالدوال يجب أن يكون قد فُحص دورُه قبل ذلك
// (resolveActor + owner/admin — انظر راوتات app/api/admin/knowledge).
//
// الاعتماد يفرض سجل تحقق: approve يكتب صفًا في knowledge_verifications
// (method='admin_review', verdict='pass') قبل تحديث الحالة، وقيد الصف
// knowledge_items_approved_requires_reviewer يمنع approved بلا مراجع.
//
// server-only: تُستدعى من راوتات السيرفر فقط.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** إشارة معرف غير موثوقة من العميل لازم تعدي قبل أي لمس للقاعدة. */
export function isValidKnowledgeId(id: unknown): id is string {
  return typeof id === "string" && UUID_LIKE_RE.test(id.trim());
}

/** الحالات التي يجوز الانتقال إلى approved/rejected منها (المسار التعليمي فقط). */
const REVIEWABLE_STATUSES = new Set(["draft", "in_review", "verified", "rejected"]);

interface KnowledgeItemDbRow {
  id: string;
  topic_key: string;
  content: string;
  status: string;
  visibility?: string | null;
  version: number;
}

async function loadItem(
  service: SupabaseClient,
  id: string,
): Promise<KnowledgeItemDbRow | null> {
  const { data, error } = await service
    .from("knowledge_items")
    .select("id, topic_key, content, status, visibility, version")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) return null;
  return data as KnowledgeItemDbRow;
}

/** لقطة النسخة الحالية قبل أي تغيير حالة — الأثر التدقيقي الكامل. */
async function snapshotVersion(
  service: SupabaseClient,
  row: KnowledgeItemDbRow,
  changedBy: string | null,
  changeNote: string,
): Promise<void> {
  await service
    .from("knowledge_item_versions")
    .upsert(
      {
        item_id: row.id,
        version: row.version,
        content: row.content,
        status: row.status,
        visibility: row.visibility ?? null,
        changed_by: changedBy,
        change_note: changeNote,
      },
      { onConflict: "item_id,version", ignoreDuplicates: true },
    );
}

export type KbAdminActionResult =
  | { ok: true; id: string; status: string }
  | { ok: false; reason: "not_found" | "invalid_transition" | "db_error"; message: string };

/* -------------------------------------------------------------------------- */
/* اعتماد — verification إلزامية قبل الحالة                                     */
/* -------------------------------------------------------------------------- */

export async function approveKnowledgeItem(
  service: SupabaseClient,
  id: string,
  reviewerId: string,
  notes?: string | null,
): Promise<KbAdminActionResult> {
  const row = await loadItem(service, id);
  if (!row) return { ok: false, reason: "not_found", message: "عنصر المعرفة غير موجود." };
  if (!REVIEWABLE_STATUSES.has(row.status)) {
    return {
      ok: false,
      reason: "invalid_transition",
      message: `لا يمكن الاعتماد من حالة "${row.status}" — المسار: draft/in_review/verified (أو rejected بعد تحرير جديد).`,
    };
  }

  // 1) سجل التحقق أولًا — الاعتماد بلا تحقق موثق ممنوع تصميمًا.
  const { error: verifyError } = await service.from("knowledge_verifications").insert({
    item_id: row.id,
    method: "admin_review",
    verdict: "pass",
    notes: notes ?? null,
    checked_by: reviewerId,
  });
  if (verifyError) {
    return { ok: false, reason: "db_error", message: verifyError.message };
  }

  // 2) لقطة النسخة قبل التغيير.
  await snapshotVersion(service, row, reviewerId, "approve");

  // 3) الحالة — قيد الصف يفرض reviewed_by/reviewed_at مع approved.
  const now = new Date().toISOString();
  const { error } = await service
    .from("knowledge_items")
    .update({
      status: "approved",
      visibility: "public",
      // Content may have changed while the item was private/rejected. Never
      // leave a stale vector available to semantic retrieval after approval.
      embedding: null,
      reviewed_by: reviewerId,
      reviewed_at: now,
      published_at: now,
      updated_at: now,
    })
    .eq("id", row.id);
  if (error) return { ok: false, reason: "db_error", message: error.message };
  return { ok: true, id: row.id, status: "approved" };
}

/* -------------------------------------------------------------------------- */
/* رفض / أرشفة                                                                 */
/* -------------------------------------------------------------------------- */

export async function rejectKnowledgeItem(
  service: SupabaseClient,
  id: string,
  reviewerId: string,
  notes?: string | null,
): Promise<KbAdminActionResult> {
  const row = await loadItem(service, id);
  if (!row) return { ok: false, reason: "not_found", message: "عنصر المعرفة غير موجود." };
  if (row.status === "approved" || row.status === "archived" || row.status === "superseded") {
    return {
      ok: false,
      reason: "invalid_transition",
      message: `لا يمكن الرفض من حالة "${row.status}" — استخدم الأرشفة.`,
    };
  }

  await snapshotVersion(service, row, reviewerId, notes ? `reject: ${notes}` : "reject");

  const now = new Date().toISOString();
  const { error } = await service
    .from("knowledge_items")
    .update({ status: "rejected", reviewed_by: reviewerId, reviewed_at: now, updated_at: now })
    .eq("id", row.id);
  if (error) return { ok: false, reason: "db_error", message: error.message };
  return { ok: true, id: row.id, status: "rejected" };
}

export async function archiveKnowledgeItem(
  service: SupabaseClient,
  id: string,
  reviewerId: string,
  notes?: string | null,
): Promise<KbAdminActionResult> {
  const row = await loadItem(service, id);
  if (!row) return { ok: false, reason: "not_found", message: "عنصر المعرفة غير موجود." };
  if (row.status === "archived") {
    return { ok: false, reason: "invalid_transition", message: "العنصر مؤرشف بالفعل." };
  }

  await snapshotVersion(service, row, reviewerId, notes ? `archive: ${notes}` : "archive");

  const now = new Date().toISOString();
  const { error } = await service
    .from("knowledge_items")
    .update({ status: "archived", archived_at: now, updated_at: now })
    .eq("id", row.id);
  if (error) return { ok: false, reason: "db_error", message: error.message };
  return { ok: true, id: row.id, status: "archived" };
}
