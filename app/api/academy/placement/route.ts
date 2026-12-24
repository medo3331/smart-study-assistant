// app/api/academy/placement/route.ts
//
// Phase 4 — اختبار تحديد مستوى أكاديمية البرمجة.
//
//   GET  → بنك الأسئلة بصيغة client-safe (بلا correctIndex — نفس قاعدة
//          buildClientExercise: العميل لا يرى الإجابة أبدًا).
//   POST → تصحيح سيرفر-سايد حتمي: العميل يرسل { answers: [{questionId, choice}] }
//          فقط؛ السيرفر يجلب الإجابات الصحيحة من البنك المحلي، ثم **يحفظ**
//          النتيجة في programming_academy_profiles عبر service role
//          (user_id من الجلسة المصادقة فقط — لا user id من body).
//
// الأمنية:
//   - requireUser — الاختبار للمسجّلين فقط.
//   - لا user id من body العميل إطلاقًا — الهوية من الجلسة فقط.
//   - saved:true يعود فقط عند نجاح الـ upsert الفعلي؛ أي فشل ⇒ saved:false +
//     saveError كود آمن — والنتيجة `report` تُرجع للعميل دائمًا (نفس عقد Phase 5).
//   - الكتابة service-role-only على programming_academy_profiles (RLS: owner read فقط).

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  buildClientPlacementQuiz,
  scorePlacement,
} from "@/lib/academy/placement";

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export async function GET() {
  const { response: authError } = await requireUser("message");
  if (authError) return authError;
  return NextResponse.json({ questions: buildClientPlacementQuiz() });
}

type PlacementBody = {
  answers?: unknown;
};

export async function POST(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as PlacementBody | null;
  const raw = body?.answers;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    return errorJson("إجابات الاختبار غير صالحة.", "INVALID_ANSWERS", 400);
  }

  // تنقية مدخلات العميل: { questionId: string, choice: number } فقط — أي
  // حقل إضافي (مثل correctIndex مزوَّر) يُسقطه التنقية قبل التصحيح.
  const answers = raw
    .map((a) => {
      const item = a as { questionId?: unknown; choice?: unknown };
      return {
        questionId: typeof item?.questionId === "string" ? item.questionId.slice(0, 100) : "",
        choice: typeof item?.choice === "number" && Number.isFinite(item.choice) ? item.choice : -1,
      };
    })
    .filter((a) => a.questionId !== "");

  const report = scorePlacement(answers);

  // حفظ النتيجة — service role فقط، والهويّة من الجلسة (user.id) لا من body.
  // ⚠️ نفس عقد Phase 5 الصادق: `saved` true فقط عند نجاح الـ upsert الفعلي —
  // أي فشل (بما فيه createServiceClient/network) ⇒ saved:false + كود خطأ آمن
  // (بلا تفاصيل DB)، والنتيجة الحتمية `report` تُرجع للعميل دائمًا.
  let saved = false;
  try {
    const admin = createServiceClient();
    const { error: saveError } = await admin.from("programming_academy_profiles").upsert(
      {
        user_id: user.id,
        level: report.level,
        starting_lesson_id: report.startingLessonId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (saveError) {
      console.warn("[academy/placement] profile save failed:", saveError.message);
    } else {
      saved = true;
    }
  } catch (e) {
    // فشل الحفظ (بما فيه إنشاء العميل/الشبكة) لا يسقط النتيجة الحتمية.
    console.warn("[academy/placement] profile save error:", (e as Error).message);
  }

  return NextResponse.json({
    report,
    saved,
    ...(saved ? {} : { saveError: "PROFILE_SAVE_FAILED" as const }),
  });
}
