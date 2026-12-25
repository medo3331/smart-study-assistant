import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { getDocumentUnits } from "@/lib/ai/ingest/retrieval";

/* ==========================================================================
   📄 /api/documents/[id]/pages — صفحات المستند المفهرسة (عارض الصفحات)
   ============================================================================
   GET — قائمة صفحات المستند مع نصها وحالتها (مقروءة/غير مقروءة).
        ملكية صارمة عبر استعلامات مقيدة بـ user_id (وRLS فوقها).
        💳 بلا Credits — قراءة بيانات فقط، لا مزوّد AI.
   ============================================================================ */

/** أقصى نص يُنقل لكل صفحة في الاستجابة — عارض الواجهة لا يحتاج أكثر. */
const MAX_PAGE_TEXT_CHARS = 8_000;

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `doc-pages:${user.id}`,
    60,
    60_000,
    "message",
  );
  if (limited) return limited;

  const { id } = await ctx.params;
  const units = await getDocumentUnits(supabase, user.id, id);
  if (units.length === 0) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "المستند غير موجود أو لم يُفهرس بعد." } },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    documentId: id,
    pageCount: units.length,
    unreadPages: units.filter((u) => u.empty).map((u) => u.page),
    pages: units.map((u) => ({
      page: u.page,
      empty: u.empty,
      text: u.text.slice(0, MAX_PAGE_TEXT_CHARS),
      truncated: u.text.length > MAX_PAGE_TEXT_CHARS,
    })),
  });
}
