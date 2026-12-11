import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { linkPreviousAttachment } from "@/lib/chat/attachment-library";

/**
 * 🔗 ربط ملف سبق فهرسته بمحادثة — بلا إعادة رفع ولا معالجة
 * POST /api/chat/attachments/link  { conversationId, documentId }
 *   جلسة + تحقق ملكية مزدوج (المستند + المحادثة) — RLS owner-only.
 */

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user || user.is_anonymous) {
    return NextResponse.json(
      { error: { code: "UNAUTHENTICATED", message: "لازم تسجّل دخول الأول." } },
      { status: 401 },
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { conversationId?: unknown; documentId?: unknown }
    | null;
  const conversationId = typeof body?.conversationId === "string" ? body.conversationId.trim() : "";
  const documentId = typeof body?.documentId === "string" ? body.documentId.trim() : "";
  if (!conversationId || !documentId) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "بيانات ناقصة." } },
      { status: 400 },
    );
  }

  const result = await linkPreviousAttachment(supabase, {
    userId: user.id,
    conversationId,
    documentId,
  });
  if (!result.ok) {
    return NextResponse.json(
      { error: { code: "LINK_FAILED", message: result.reason } },
      { status: 400 },
    );
  }
  return NextResponse.json({
    ok: true,
    attachmentId: result.attachmentId,
    status: result.status,
    name: result.originalName,
  });
}
