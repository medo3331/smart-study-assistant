// app/api/admin/knowledge/drafts/route.ts
// Owner/admin-only ingestion of extraction output into private knowledge drafts.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { resolveActor } from "@/lib/policy";
import { createServiceClient } from "@/lib/supabase/admin";
import { ingestKnowledgeDrafts } from "@/lib/ai/knowledge/kb-drafts";

export async function POST(req: Request) {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  const actor = await resolveActor(supabase, user.id, user.email ?? null);
  if (!(actor.isOwner || actor.role === "admin")) {
    return NextResponse.json(
      { error: { message: "غير مصرح — إنشاء مسودات المعرفة للمالك/الأدمن فقط." } },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: { message: "صيغة الطلب غير صالحة." } }, { status: 400 });
  }

  let result: Awaited<ReturnType<typeof ingestKnowledgeDrafts>>;
  try {
    result = await ingestKnowledgeDrafts(createServiceClient(), body, {
      // The authenticated user is the only owner identity accepted here.
      createdBy: user.id,
      source: (body as { source?: unknown }).source,
    });
  } catch {
    return NextResponse.json(
      { error: { message: "تعذر حفظ مسودات المعرفة. حاول مرة أخرى." } },
      { status: 500 },
    );
  }

  const hasDbError = result.errors.some((error) => error.reason === "db_error");
  const hasPartialSuccess = result.created.length > 0 || result.duplicates.length > 0;
  const status = hasDbError
    ? hasPartialSuccess
      ? 207
      : 500
    : result.errors.length > 0
      ? hasPartialSuccess
        ? 207
        : 400
      : result.created.length > 0
        ? 201
        : 200;

  return NextResponse.json(
    {
      success: result.ok,
      created: result.created,
      duplicates: result.duplicates,
      errors: result.errors,
    },
    { status },
  );
}
