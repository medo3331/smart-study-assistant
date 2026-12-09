/* ==========================================================================
   POST /api/exam-prep/[id]/approve — اعتماد خطة الاستعداد (Guided Planning)
   DELETE — إلغاء المقترح (رفض الخطة).
   --------------------------------------------------------------------------
   • الاعتماد هو لحظة التفعيل الوحيدة: `status: proposed → active`.
   • تعديلات الطالب (عناوين/أوصاف الأيام فقط) تُدمج قبل الاعتماد — الأدوار
     والأرقام لا تُقبل من العميل (عقد `planShape`).
   • كل الكتابة عبر عميل الطالب (RLS مالك) — لا service-role هنا: لا مفاتيح
     ولا بيانات عابرة للمستخدمين في الرحلة.
   • بلا AI وبلا كريدت — عرض/اعتماد خطة محفوظة لا يستهلك شيئاً.
   ========================================================================== */

import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import {
  approvePrepPlan,
  fetchPrepForUser,
} from "@/lib/exam-prep";

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase, response: authError } = await requireUser("success");
    if (authError) return authError;

    const { id } = await ctx.params;
    const body = await req.json().catch(() => ({}));
    const edits = (body as { days?: unknown } | null)?.days ?? null;

    const found = await fetchPrepForUser(supabase, user.id, id);
    if (found.error) {
      return NextResponse.json({ success: false, error: found.error }, { status: 500 });
    }
    if (!found.data) {
      return NextResponse.json(
        { success: false, error: "الرحلة مش موجودة." },
        { status: 404 }
      );
    }

    const approved = await approvePrepPlan(supabase, user.id, found.data, edits as never);
    if (!approved.data) {
      const status = approved.error.includes("مش في حالة") ? 409 : 400;
      return NextResponse.json({ success: false, error: approved.error }, { status });
    }

    return NextResponse.json({ success: true, data: { plan: approved.data } });
  } catch (error) {
    console.error("exam-prep approve error:", error);
    return NextResponse.json({ success: false, error: "خطأ غير متوقع." }, { status: 500 });
  }
}
