// ===========================================================================
// 🎫 P-Ticket — تذكرة رفع مرفق شات على باكت community (نفس مسار/سياسات
//    conversations/upload) — بدون صفوف DB، بدون pipeline مساحة عمل:
//    المرفق الشاتي يعيش في conversation_attachments (TTL 30 يوم) زي ما هو.
// ===========================================================================

import { createClient } from "@/lib/supabase/server";
import { v4 as uuidv4 } from "uuid";

const BUCKET = "community";
const UPLOAD_URL_TTL_SECONDS = 60 * 60;

export type ChatUploadTicket = { path: string; signedUrl: string };

/** مسار مرفق شات — أول فولدر لازم يكون user_id (سياسة الباكت). */
export function buildChatAttachmentPath(userId: string, filename: string): string {
  const ext = filename.includes(".")
    ? filename.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "bin"
    : "bin";
  return `${userId}/chat/${uuidv4()}.${ext}`;
}

/** توليد تذكرة رفع موقّعة — فشلها يرمي (النداء بيتعامل معاه كفشل رفع عادي). */
export async function ensureChatUploadTicket(
  userId: string,
  filename: string,
): Promise<ChatUploadTicket> {
  const supabase = await createClient();
  const path = buildChatAttachmentPath(userId, filename);
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUploadUrl(path, { upsert: false });
  if (error || !data?.signedUrl) {
    console.error(`[chat/upload-ticket] فشل توليد التذكرة — ${error?.message}`);
    throw new Error("UPLOAD_TICKET_FAILED");
  }
  return { path, signedUrl: data.signedUrl };
}

/** التحقق من مسار مرفق شات — ملكية صارمة قبل أي قراءة من التخزين. */
export function isOwnedChatAttachmentPath(path: string, userId: string): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 512) return false;
  if (path.includes("..") || path.includes("\\")) return false;
  // الشكل المسموح فقط: {userId}/chat/{uuid}.{ext}
  return path.startsWith(`${userId}/chat/`) && /^[\w\-./]+$/.test(path);
}

export const CHAT_ATTACHMENT_BUCKET = BUCKET;
