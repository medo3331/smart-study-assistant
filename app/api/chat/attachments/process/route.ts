import { NextResponse, type NextRequest } from "next/server";

import { createServiceClient } from "@/lib/supabase/admin";
import {
  attachmentProcessSecret,
  processConversationAttachment,
  retryPartialAttachmentPages,
  verifyAttachmentToken,
} from "@/lib/chat/attachment-processing";

/**
 * ⚙️ المعالجة الخلفية لمرفقات الشات — Phase 0.5b.
 *
 * الاستخراج والفهرسة على PDF كبير ممكن ياخدوا دقايق — ما نقطعناش العملية
 * (نفس مبرر files/complete). الشات (60s) يطلقها عبر after() بنداء داخلي
 * موقّع HMAC — لا جلسة مستخدم ولا كوكيز هنا: **service-only**.
 *
 * الأمان:
 *   · التوقيع HMAC-SHA256(attachmentId) بسرّ مستقل `ATTACHMENT_TOKEN_SECRET`
 *     (لا مفتاح الخدمة) — أي POST بدون توكن صحيح يُرفض 401. غياب السرّ في
 *     البيئة ⇒ 503 (باب مقفول). التوكنات قصيرة العمر: تدوير السرّ يبطل
 *     القديمة وهو متوقع ومقبول.
 *   · الـattachmentId وحده لا يمنح أي وصول لبيانات — الناتج حالة معالجة فقط،
 *     والقراءة الفعلية للمرفقات تظل عبر RLS في مسارات القراءة.
 */

/** المعالجة الكاملة لمئات الصفحات + embeddings — نفس سقف files/complete المُثبت. */
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const secret = attachmentProcessSecret();
  if (!secret) {
    return NextResponse.json(
      { error: { code: "SERVICE_UNCONFIGURED", message: "المعالجة الخلفية غير مهيأة." } },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { attachmentId?: unknown; token?: unknown; retry?: unknown }
    | null;
  const attachmentId = typeof body?.attachmentId === "string" ? body.attachmentId : "";
  const token = typeof body?.token === "string" ? body.token : "";
  const retry = body?.retry === true;
  if (!attachmentId || !token) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "بيانات ناقصة." } },
      { status: 400 },
    );
  }
  // نداء الاسترداد (retry) يتوقع نطاق توكن مستقل — توكن المعالجة الأولية لا يصلح له.
  if (!verifyAttachmentToken(attachmentId, token, secret, retry ? "retry" : "")) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "توكن غير صالح." } },
      { status: 401 },
    );
  }

  try {
    const service = createServiceClient();
    const result = retry
      ? await retryPartialAttachmentPages(service, attachmentId)
      : await processConversationAttachment(service, attachmentId);
    return NextResponse.json(result);
  } catch (e) {
    console.error("attachments/process:", (e as Error)?.message || String(e));
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "فشل غير متوقع في المعالجة." } },
      { status: 500 },
    );
  }
}
