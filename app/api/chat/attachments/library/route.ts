import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { listPreviousAttachments } from "@/lib/chat/attachment-library";

/**
 * 🗂️ مكتبة مرفقات الطالب السابقة — «اختر من ملفاتي» (Phase ذاكرة المرفقات)
 * GET /api/chat/attachments/library
 *   جلسة + RLS — ملفاته فقط، مميزة بالـchecksum، الأحدث استخدامًا.
 */

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user || user.is_anonymous) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "لازم تسجّل دخول الأول." } },
      { status: 401 },
    );
  }
  try {
    const attachments = await listPreviousAttachments(supabase, user.id);
    return NextResponse.json({ ok: true, attachments });
  } catch {
    return NextResponse.json({ ok: true, attachments: [] });
  }
}
