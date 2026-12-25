/* ==========================================================================
   DELETE /api/exam-prep/[id] — إلغاء مقترح رحلة الاستعداد (رفض الخطة).
   حذف صف `exam_plans` بحالة proposed فقط — الأيام معه cascade.
   عبر عميل الطالب (RLS مالك). بلا AI وبلا كريدت.
   ========================================================================== */

import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { discardPrepPlan } from "@/lib/exam-prep";

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { user, supabase, response: authError } = await requireUser("success");
    if (authError) return authError;

    const { id } = await ctx.params;
    const result = await discardPrepPlan(supabase, user.id, id);
    if (result.error) {
      return NextResponse.json({ success: false, error: result.error }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("exam-prep discard error:", error);
    return NextResponse.json({ success: false, error: "خطأ غير متوقع." }, { status: 500 });
  }
}
