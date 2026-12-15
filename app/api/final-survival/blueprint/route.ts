import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  parseBlueprint,
  BLUEPRINT_MCQ_MAX,
  BLUEPRINT_PART_MAX,
} from "@/lib/journey-game";

/* ============================================================================
   POST /api/final-survival/blueprint
   ----------------------------------------------------------------------------
   الطالب يوصف شكل الفاينل الحقيقي (MCQ / مقالي / مسائل) فيتخزن في
   exam_plans.journey.exam_blueprint — نفس العمود اللي الرحلة أصلاً بتتخزن فيه،
   مفيش migration ولا جدول جديد.

   الأمان:
   • عميل الطالب نفسه + RLS "owner updates" — مفيش عميل خدمة هنا، والقراءة
     قبل الكتابة بتفلتر بـ user_id عشان الرسائل ماتفضحش وجود خطة غيرانه.
   • parseBlueprint هو الحكم الوحيد على الصلاحية — أي قيمة برة الحدود ⇒ 400
     من غير ما نلمس السطر.
   ========================================================================== */

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "لازم تسجل دخول." }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "شكل الطلب مش صحيح." }, { status: 400 });
  }
  const rec = (body ?? {}) as Record<string, unknown>;
  const planId = typeof rec.planId === "string" ? rec.planId : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(planId)) {
    return NextResponse.json({ error: "معرّف الرحلة مش صحيح." }, { status: 400 });
  }

  const blueprint = parseBlueprint({ mcq: rec.mcq, essay: rec.essay, problems: rec.problems });
  if (!blueprint) {
    return NextResponse.json(
      {
        error: `أرقام مش صالحة — MCQ من 1 لـ${BLUEPRINT_MCQ_MAX}، والمقالي/المسائل من 0 لـ${BLUEPRINT_PART_MAX}.`,
      },
      { status: 400 }
    );
  }

  // قراءة الخطة (مالك فقط عبر RLS) عشان ندمج exam_blueprint جوه journey الموجود.
  const { data: planRow, error: planError } = await supabase
    .from("exam_plans")
    .select("journey")
    .eq("id", planId)
    .single();
  if (planError || !planRow) {
    return NextResponse.json({ error: "الرحلة مش موجودة." }, { status: 404 });
  }
  const journey =
    typeof planRow.journey === "object" && planRow.journey !== null
      ? (planRow.journey as Record<string, unknown>)
      : {};

  const { error: updateError } = await supabase
    .from("exam_plans")
    .update({ journey: { ...journey, exam_blueprint: blueprint } })
    .eq("id", planId);
  if (updateError) {
    console.error("blueprint update failed:", updateError.message);
    return NextResponse.json({ error: "تعذر الحفظ — جرّب تاني." }, { status: 500 });
  }

  return NextResponse.json({ success: true, blueprint });
}
