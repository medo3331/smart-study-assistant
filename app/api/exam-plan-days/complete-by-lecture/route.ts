/* ======================================================================
   POST /api/exam-plan-days/complete-by-lecture — الإتمام الحقيقي ⚡
   ----------------------------------------------------------------------
   اليوم في خطة الامتحان مايتحسبش منجز لمجرد فتح المحاضرة — بيبقى منجز
   لما الطالب ينجح في اختبارها في مساحة الدرس (≥٦٠٪ محسوبة كلاينت من
   McqQuiz — تحيّز محتمل يضرّ صاحبه فقط: بيقفّل يوماً هو لسه محتاجه).

   الملكية: التحديث بفلتر user_id صريح (تحت RLS) + is_done=false فقط —
   إعادة النجاح ما بترجّعش يوم مخلّص لأ. رد 200 حتى لو صفر أيام:
   المحاضرة دي مش في أي خطة — سلوك طبيعي مش خطأ.
   ====================================================================== */

import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { completeExamDayByLecture } from "@/lib/exam-plans";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit("day-complete:" + user.id, 20, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as { lectureId?: unknown } | null;
    const lectureId = typeof body?.lectureId === "string" ? body.lectureId : "";
    if (!UUID_RE.test(lectureId)) {
      return NextResponse.json({ error: { message: "معرّف المحاضرة غير صالح." } }, { status: 400 });
    }

    const { data, error } = await completeExamDayByLecture(supabase, user.id, lectureId);
    if (error) {
      return NextResponse.json({ error: { message: error.message } }, { status: 500 });
    }
    return NextResponse.json({ completedDays: data?.completedDays ?? 0 });
  } catch (err) {
    console.error("complete-by-lecture error:", err);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع." } }, { status: 500 });
  }
}
