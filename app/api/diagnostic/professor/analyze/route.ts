/* ======================================================================
   POST /api/diagnostic/professor/analyze — تحليل نمط امتحان الدكتور
   ----------------------------------------------------------------------
   الطالب بيبعت نص امتحان دكتوره، النظام بيحلل النمط (صياغة/صعوبة/تكرار)
   ويحفظه كبروفايل. الكريدت واحد قبل النداء وبيترجّع عند الفشل.
   مفيش أسئلة ولا إجابات بتتخترع هنا — تحليل نمط فقط.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import {
  PROFESSOR_GUARD_MODEL_ID,
  PROFESSOR_SOURCE_MAX_CHARS,
  PROFESSOR_SOURCE_MIN_CHARS,
  analyzeProfessorExam,
} from "@/lib/ai/professor-style";

interface ProfileRow {
  id: string;
  subject_name: string;
  title: string;
  style_summary: unknown;
  created_at: string;
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit("prof-analyze:" + user.id, 5, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as {
      subjectName?: unknown;
      title?: unknown;
      text?: unknown;
    } | null;

    const subjectName =
      typeof body?.subjectName === "string" ? body.subjectName.trim().slice(0, 120) : "";
    const title =
      typeof body?.title === "string" && body.title.trim().length > 0
        ? body.title.trim().slice(0, 160)
        : "امتحان الدكتور";
    const text = typeof body?.text === "string" ? body.text : "";

    if (!subjectName) {
      return NextResponse.json({ error: "لازم تكتب اسم المادة." }, { status: 400 });
    }
    if (text.trim().length < PROFESSOR_SOURCE_MIN_CHARS) {
      return NextResponse.json(
        {
          error: `النص قصير أوي — محتاجين امتحان حقيقي (على الأقل ${PROFESSOR_SOURCE_MIN_CHARS} حرف) عشان نحلل نمطه.`,
        },
        { status: 400 }
      );
    }

    // حارس الكروت — قبل أي نداء للموديل.
    const guard = await guardAiAccessAndReserve(supabase, user.id, PROFESSOR_GUARD_MODEL_ID);
    if (!guard.ok) {
      return guard.response;
    }

    let summary;
    try {
      summary = await analyzeProfessorExam(subjectName, text);
    } catch (err) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.error("professor analyze failed:", err);
      return NextResponse.json(
        { error: "تعذر تحليل نمط الامتحان — اتأكد إن النص مقروء وحاول تاني. الكريدت اترجّع." },
        { status: 502 }
      );
    }

    const { data: profile, error: insertError } = await supabase
      .from("professor_exam_profiles")
      .insert({
        user_id: user.id,
        subject_name: subjectName,
        title,
        source_text: text.slice(0, PROFESSOR_SOURCE_MAX_CHARS),
        style_summary: summary,
      })
      .select("id, subject_name, title, style_summary, created_at")
      .single();

    if (insertError || !profile) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.error("professor profile insert failed:", insertError);
      return NextResponse.json({ error: "تعذر حفظ التحليل — جرّب تاني." }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      data: {
        profile: profile as ProfileRow,
        summary,
      },
    });
  } catch (err) {
    console.error("professor analyze error:", err);
    return NextResponse.json({ error: "حصل خطأ غير متوقع." }, { status: 500 });
  }
}

export const runtime = "nodejs";
