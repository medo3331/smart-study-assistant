/**
 * 💰 Phase 0.5c — حصص المرفقات من app_settings
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد (تصميم 0.5 §2):
 *   · القيم مفاتيح `doc_quota_*` في app_settings — يتغيّرها الأدمن بدون
 *     deploy، وdefaults في الكود لو المفتاح غايب.
 *   · **fail-open محافظ**: فشل قراءة الإعدادات ⇒ defaults الكود؛ فشل استعلام
 *     العدّ ⇒ السماح (لا نعطّل الشات بسبب مشكلة عدّ) — الفشل يُسجَّل فقط.
 *   · لا ارتباط باسم خطة اشتراك هنا — الربط بالخطة (Free/Pro/Ultra) عند
 *     التنفيذ فقط عبر entitlements، ومنطق التخزين لا يعرف أسماء الخطط.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export interface DocQuotas {
  /** أقصى عدد مرفقات لكل محادثة. */
  maxFilesPerConv: number;
  /** إجمالي بايتات المرفقات المسموح في المحادثة الواحدة. */
  convTotalBytes: number;
  /** إجمالي بايتات مرفقات المستخدم عبر كل المحادثات. */
  userTotalBytes: number;
  /** أقصى عمليات رفع (تسجيل مرفق) في الساعة لكل مستخدم. */
  uploadsPerHour: number;
}

const DEFAULT_QUOTAS: DocQuotas = {
  maxFilesPerConv: 10,
  convTotalBytes: 150 * 1024 * 1024, // 150MB
  userTotalBytes: 2 * 1024 * 1024 * 1024, // 2GB
  uploadsPerHour: 10,
};

const QUOTA_KEYS = [
  "doc_quota_max_files_per_conv",
  "doc_quota_conv_total_bytes",
  "doc_quota_user_total_bytes",
  "doc_quota_uploads_per_hour",
] as const;

function toInt(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** قراءة الحصص — غياب الجدول/المفاتيح ⇒ defaults الكود (fail-open). */
export async function readDocQuotas(supabase: SupabaseClient): Promise<DocQuotas> {
  try {
    const { data, error } = await supabase
      .from("app_settings")
      .select("key,value")
      .in("key", [...QUOTA_KEYS]);
    if (error || !data || data.length === 0) return { ...DEFAULT_QUOTAS };
    const map = new Map((data as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]));
    return {
      maxFilesPerConv: toInt(map.get("doc_quota_max_files_per_conv"), DEFAULT_QUOTAS.maxFilesPerConv),
      convTotalBytes: toInt(map.get("doc_quota_conv_total_bytes"), DEFAULT_QUOTAS.convTotalBytes),
      userTotalBytes: toInt(map.get("doc_quota_user_total_bytes"), DEFAULT_QUOTAS.userTotalBytes),
      uploadsPerHour: toInt(map.get("doc_quota_uploads_per_hour"), DEFAULT_QUOTAS.uploadsPerHour),
    };
  } catch {
    return { ...DEFAULT_QUOTAS };
  }
}

export type QuotaDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * فحص الحصص قبل تسجيل مرفق جديد — أربعة قيود (تصميم 0.5 §2):
 *   عدد الملفات/محادثة · بايتات المحادثة · بايتات المستخدم · رفع/ساعة.
 * فشل أي استعلام ⇒ allowed (fail-open) — الحماية الأساسية RLS + TTL.
 */
export async function checkAttachmentQuota(
  supabase: SupabaseClient,
  input: { userId: string; conversationId: string; incomingBytes: number },
): Promise<QuotaDecision> {
  const quotas = await readDocQuotas(supabase);
  const safeBytes = Number.isFinite(input.incomingBytes) && input.incomingBytes > 0 ? input.incomingBytes : 0;

  // ١) عدد الملفات في المحادثة + ٢) بايتات المحادثة.
  try {
    const { data: convRows, error } = await supabase
      .from("conversation_attachments")
      .select("file_size, created_at")
      .eq("user_id", input.userId)
      .eq("conversation_id", input.conversationId);
    if (!error && Array.isArray(convRows)) {
      if (convRows.length >= quotas.maxFilesPerConv) {
        return { allowed: false, reason: `وصلت للحد الأقصى (${quotas.maxFilesPerConv} ملفات في المحادثة).` };
      }
      const convBytes = convRows.reduce(
        (sum, r) => sum + (typeof r.file_size === "number" ? r.file_size : 0),
        0,
      );
      if (convBytes + safeBytes > quotas.convTotalBytes) {
        return { allowed: false, reason: "مساحة مرفقات المحادثة ممتلئة — ابدأ محادثة جديدة أو احذف ملفات قديمة." };
      }
    }
  } catch {
    // fail-open — الحصص ليست سببًا لكسر الشات.
  }

  // ٣) بايتات المستخدم + ٤) معدل الرفع بالساعة.
  try {
    const hourAgoIso = new Date(Date.now() - 3600 * 1000).toISOString();
    const { data: userRows, error } = await supabase
      .from("conversation_attachments")
      .select("file_size, created_at")
      .eq("user_id", input.userId)
      .gte("created_at", hourAgoIso);
    if (!error && Array.isArray(userRows)) {
      const hourUploads = userRows.length;
      // بايتات المستخدم الإجمالية تحتاج استعلامًا بلا حد زمني — عدّ خفيف عمود واحد.
      if (hourUploads >= quotas.uploadsPerHour) {
        return { allowed: false, reason: "سرعة رفع عالية — حاول بعد قليل." };
      }
      const { data: allRows, error: allError } = await supabase
        .from("conversation_attachments")
        .select("file_size")
        .eq("user_id", input.userId);
      if (!allError && Array.isArray(allRows)) {
        const userBytes = allRows.reduce(
          (sum, r) => sum + (typeof r.file_size === "number" ? r.file_size : 0),
          0,
        );
        if (userBytes + safeBytes > quotas.userTotalBytes) {
          return { allowed: false, reason: "مساحة التخزين الكلية ممتلئة — امسح ملفات قديمة أو رقّ خطتك." };
        }
      }
    }
  } catch {
    // fail-open.
  }

  return { allowed: true };
}
