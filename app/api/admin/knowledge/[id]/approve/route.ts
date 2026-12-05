// app/api/admin/knowledge/[id]/approve/route.ts
//
// Phase 5 — Knowledge Intelligence: اعتماد عنصر معرفة (مسار بشري حصري).
//
// البوابة: requireUser + resolveActor — يُسمح لـ owner/admin فقط
// (ملاحظة: لا يوجد مفتاح صلاحية "knowledge.manage" في lib/auth-roles بعد —
// الفحص بالدور، والتوسيع لمفتاح صلاحية مخصص نقطة دمج موثقة في ملف الملاحظات).
// الكتابة عبر service role حصرًا (RLS بلا أي سياسة كتابة للعملاء)، والاعتماد
// يفرض صف تحقق في knowledge_verifications قبل تغيير الحالة.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { resolveActor } from "@/lib/policy";
import { createServiceClient } from "@/lib/supabase/admin";
import { approveKnowledgeItem, isValidKnowledgeId } from "@/lib/ai/knowledge/kb-admin-actions";

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  const actor = await resolveActor(supabase, user.id, user.email ?? null);
  if (!(actor.isOwner || actor.role === "admin")) {
    return NextResponse.json(
      { error: { message: "غير مصرح — الاعتماد للمالك/الأدمن فقط." } },
      { status: 403 },
    );
  }

  const { id } = await ctx.params;
  if (!isValidKnowledgeId(id)) {
    return NextResponse.json({ error: { message: "معرف غير صالح." } }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const notes = typeof (body as { notes?: unknown } | null)?.notes === "string"
    ? (body as { notes: string }).notes.slice(0, 500)
    : null;

  const service = createServiceClient();
  const result = await approveKnowledgeItem(service, id.trim(), user.id, notes);
  if (!result.ok) {
    const status = result.reason === "not_found" ? 404 : result.reason === "invalid_transition" ? 409 : 500;
    return NextResponse.json({ error: { message: result.message } }, { status });
  }
  return NextResponse.json({ success: true, id: result.id, status: result.status });
}
