// ===========================================================================
// MAGICLY — P-Ticket: رفع مرفقات الشات بالتذكرة الموقّعة
// ---------------------------------------------------------------------------
// POST /api/chat/upload-ticket — JSON { filename, size }
//   → تذكرة رفع موقّعة على باكت 'community' بمسار {user_id}/chat/{uuid}.ext
//     (نفس مسار وسياسات conversations/upload — RLS مثبتة ومجرّبة).
//
// ليه؟ الشات كان بيبعت الملف جوه جسم الطلب ⇒ حد Vercel ~4.5MB كان بيرفض
// أي ملف أكبر قبل ما يوصل أصلًا. هنا الملف بيطلع للتخزين مباشرة من جهاز
// الطالب (عمره ما بيلمس الفانكشن) والسيرفر بيقراه من التخزين وقت التحليل.
// ===========================================================================

import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/api-guard";
import { fileCategory } from "@/lib/files/storage";
import { ensureChatUploadTicket } from "@/lib/chat/upload-ticket";

/** حدود مرفقات الشات عبر التذكرة — أكبر بكتير من حد الطلب القديم (4.4MB). */
export const CHAT_TICKET_LIMITS = {
  pdf: 25 * 1024 * 1024,
  word: 25 * 1024 * 1024,
  text: 2 * 1024 * 1024,
  image: 8 * 1024 * 1024,
} as const;

export async function POST(request: NextRequest) {
  try {
    const { requireUser } = await import("@/lib/api-guard");
    const { user, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`chat-upload:${user.id}`, 20, 60_000, "message");
    if (limited) return limited;

    const body = (await request.json().catch(() => null)) as
      | { filename?: unknown; size?: unknown }
      | null;
    const filename = typeof body?.filename === "string" ? body.filename.trim() : "";
    const size = typeof body?.size === "number" ? body.size : NaN;
    if (!filename || !Number.isFinite(size) || size <= 0) {
      return NextResponse.json(
        { ok: false, error: { code: "BAD_REQUEST", message: "طلب غير صالح — مفيش اسم أو حجم ملف." } },
        { status: 400 },
      );
    }

    const category = fileCategory(filename);
    if (!category || !(category in CHAT_TICKET_LIMITS)) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_FILE_TYPE", message: "نوع الملف غير مدعوم في الشات. المسموح: PDF, Word, نص, صور." } },
        { status: 415 },
      );
    }
    const max = CHAT_TICKET_LIMITS[category as keyof typeof CHAT_TICKET_LIMITS];
    if (size > max) {
      const mb = Math.round(max / (1024 * 1024));
      return NextResponse.json(
        { ok: false, error: { code: "FILE_TOO_LARGE", message: `حجم الملف كبير أوي للشات — الحد ${mb} ميجا. الملفات الأكبر ارفعها في مساحة عملك.` } },
        { status: 413 },
      );
    }

    const ticket = await ensureChatUploadTicket(user.id, filename);
    return NextResponse.json({ ok: true, ...ticket });
  } catch (error) {
    console.error("chat/upload-ticket:", error);
    return NextResponse.json(
      { ok: false, error: { code: "UNKNOWN", message: "حصل خطأ غير متوقع أثناء تجهيز الرفع. حاول تاني." } },
      { status: 500 },
    );
  }
}
