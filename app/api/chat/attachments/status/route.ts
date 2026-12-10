import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getConversationAttachments } from "@/lib/chat/attachments";

/**
 * 📊 Phase 0.5c — حالة مرفقات محادثة (polling للواجهة)
 *
 * GET /api/chat/attachments/status?conversationId=<uuid>
 *   → قائمة مرفقات المحادثة (id/اسم/حالة/brief/صفحات متعذرة) بعد RLS
 *     + فلتر صريح (user_id + conversation_id معًا — العزل الحاسم).
 *   · جلسة مستخدم حقيقية فقط (لا زوار).
 *   · فشل الجدول (migration غير منفذة) ⇒ قائمة فاضية 200 — الواجهة تكمل.
 */

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user || user.is_anonymous) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "لازم تسجّل دخول الأول." } },
      { status: 401 },
    );
  }

  const conversationId = request.nextUrl.searchParams.get("conversationId") ?? "";
  if (!conversationId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "مفيش معرّف محادثة." } },
      { status: 400 },
    );
  }

  try {
    const attachments = await getConversationAttachments(supabase, user.id, conversationId);
    return NextResponse.json({
      ok: true,
      conversationId,
      serverTime: new Date().toISOString(),
      attachments,
    });
  } catch (e) {
    console.warn("attachments/status:", (e as Error)?.message || String(e));
    return NextResponse.json({ ok: true, conversationId, attachments: [] });
  }
}
