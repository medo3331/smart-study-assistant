// app/api/language-academy/placement/route.ts
//
// Phase 5 — Language Academy: اختبار تحديد مستوى CEFR (A1..C2).
//
//   GET  → بنك الأسئلة بصيغة client-safe (بلا correctIndex — نفس قاعدة
//          buildClientPlacementQuiz: العميل لا يرى الإجابة أبدًا).
//   POST → تصحيح سيرفر-سايد حتمي: العميل يرسل { answers: [{questionId, choice}], goal? }
//          فقط؛ السيرفر يجلب الإجابات الصحيحة من البنك المحلي، ويحفظ المستوى
//          والهدف في language_academy_profiles عبر service role فقط.
//
// الأمنية:
//   - requireUser — الاختبار للمسجّلين فقط.
//   - لا user id من body العميل إطلاقًا — الهوية من الجلسة فقط.
//   - goal (إن أُرسل) يُقبل من whitelist فقط (isLanguageGoal).
//   - الكتابة service-role فقط (RLS: لا سياسات كتابة للعملاء).
//   - الرد صادق: saved:true فقط عند نجاح الـ upsert الفعلي؛ أي فشل ⇒
//     saved:false + saveError (بلا تفاصيل DB) — الواجهة ماتدّعيش بالحفظ.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  buildClientPlacementQuiz,
  isLanguageGoal,
  scoreCefrPlacement,
  type LanguageGoal,
} from "@/lib/language-academy/cefr";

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
  goal?: unknown;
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

  const goal: LanguageGoal | null = isLanguageGoal(body?.goal) ? body.goal : null;

  const report = scoreCefrPlacement(answers);

  // حفظ المستوى/الهدف — service role فقط (الكتابة محظورة على العملاء بـ RLS).
  // goal غير المرسل ⇒ يُحفظ الحالي (أو general لأول مرة).
  // ⚠️ `saved` صادق: true فقط عند نجاح الـ upsert الفعلي — أي فشل ⇒ saved:false
  // وكود خطأ آمن (بلا تفاصيل DB) عشان الواجهة ماتدّعيش إن الحفظ نجح.
  let saved = false;
  try {
    const admin = createServiceClient();
    const { data: existing } = await admin
      .from("language_academy_profiles")
      .select("goal")
      .eq("user_id", user.id)
      .maybeSingle();
    const nextGoal: LanguageGoal = goal ?? (isLanguageGoal(existing?.goal) ? existing.goal : "general");
    const { error } = await admin.from("language_academy_profiles").upsert(
      {
        user_id: user.id,
        cefr_level: report.level,
        goal: nextGoal,
        target_language: "en",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (error) {
      console.warn("[language-academy/placement] profile save failed:", error.message);
    } else {
      saved = true;
    }
  } catch (e) {
    // فشل الحفظ لا يسقط النتيجة الحتمية — تُرجع للعميل مع saved:false.
    console.warn("[language-academy/placement] profile save error:", (e as Error).message);
  }

  return NextResponse.json({
    report,
    saved,
    ...(saved ? {} : { saveError: "PROFILE_SAVE_FAILED" as const }),
  });
}
