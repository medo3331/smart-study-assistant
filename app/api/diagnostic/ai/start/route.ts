/* ======================================================================
   POST /api/diagnostic/ai/start — توليد تشخيص AI لمادة الطالب
   ----------------------------------------------------------------------
   المادة نص حر (زي مواد خطط الامتحان)، والتأسيس من محاضرات الطالب نفسه
   (transcript_text) — ممنوع توليد بدون محتوى. كريدت واحد محجوز قبل أي
   نداء للموديل وبيترجّع لو فشل التوليد (نفس نمط /api/lectures/[id]/process).
   مفتاح الإجابة يُكتب في db/173 (جدول مغطى) ولا يخرج في الرد أبدًا.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import {
  AI_DIAGNOSTIC_GUARD_MODEL_ID,
  AI_DIAGNOSTIC_MAX_LECTURES,
  AI_DIAGNOSTIC_QUESTION_COUNT,
  DiagnosticGenerationError,
  FINAL_SIM_QUESTION_COUNT,
  generateDiagnosticQuestions,
  resolveSimDurationSeconds,
  type DiagnosticMode,
} from "@/lib/ai/diagnostic-ai";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface GeneratedQuestionRow {
  id: string;
  question_number: number;
  question_text: string;
  options: string[];
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit("ai-diag-start:" + user.id, 5, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as {
      subjectName?: unknown;
      lectureIds?: unknown;
      mode?: unknown;
      durationSeconds?: unknown;
    } | null;

    const subjectName =
      typeof body?.subjectName === "string" ? body.subjectName.trim().slice(0, 120) : "";
    if (!subjectName) {
      return NextResponse.json({ error: "لازم تكتب اسم المادة." }, { status: 400 });
    }

    // الوضع: تشخيص عادي أو محاكاة نهائية بوقت حقيقي (db/174) — أي قيمة تانية
    // بتترجّع تشخيص عادي، ومافيش ثقة بعمليل في تحديد الوضع.
    const mode: DiagnosticMode = body?.mode === "final_sim" ? "final_sim" : "diagnostic";
    const durationSeconds =
      mode === "final_sim" ? resolveSimDurationSeconds(body?.durationSeconds) : null;
    const questionCount = mode === "final_sim" ? FINAL_SIM_QUESTION_COUNT : AI_DIAGNOSTIC_QUESTION_COUNT;

    // المحاضرات: إما ids محددة من الطالب، أو أحدث محاضراته اللي فيها تفريغ.
    // القراءة بعميل المستخدم تحت RLS — مستحيل نشوف محاضرة مش بتاعته.
    const requestedIds = Array.isArray(body?.lectureIds)
      ? body.lectureIds.filter(
          (id): id is string => typeof id === "string" && UUID_RE.test(id)
        )
      : [];

    let query = supabase
      .from("lectures")
      .select("id, title, transcript_text")
      .neq("transcript_text", "")
      .order("created_at", { ascending: false })
      .limit(30);
    if (requestedIds.length > 0) {
      query = query.in("id", requestedIds.slice(0, AI_DIAGNOSTIC_MAX_LECTURES));
    }
    const { data: lectureRows, error: lectureError } = (await query) as {
      data: Array<{ id: string; title: string; transcript_text: string | null }> | null;
      error: { message: string } | null;
    };
    if (lectureError) {
      return NextResponse.json({ error: "مش قادرين نقرأ محاضراتك." }, { status: 500 });
    }

    const lectures = (lectureRows ?? [])
      .filter(
        (l): l is { id: string; title: string; transcript_text: string } =>
          Boolean(l.transcript_text && l.transcript_text.trim().length > 40)
      )
      .slice(0, AI_DIAGNOSTIC_MAX_LECTURES);

    if (lectures.length === 0) {
      return NextResponse.json(
        {
          error:
            "محتاجين محاضرة فيها تفريغ نصي على الأقل عشان نبني أسئلة من محتواها الحقيقي — ارفع محاضرة المادة الأول.",
        },
        { status: 422 }
      );
    }

    // حارس الكروت — قبل أي نداء للموديل، وبيرجّع الراوت الجاهزة زي ما هي.
    const guard = await guardAiAccessAndReserve(supabase, user.id, AI_DIAGNOSTIC_GUARD_MODEL_ID);
    if (!guard.ok) {
      return guard.response;
    }

    let questions;
    try {
      questions = await generateDiagnosticQuestions(
        subjectName,
        lectures.map((l) => ({ id: l.id, title: l.title, transcriptText: l.transcript_text })),
        questionCount
      );
    } catch (err) {
      // الطالب مايتحمّلش كريدت على فشل مش من فعله.
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      if (err instanceof DiagnosticGenerationError) {
        return NextResponse.json({ error: err.message }, { status: 502 });
      }
      console.error("ai diagnostic generation failed:", err);
      return NextResponse.json(
        { error: "تعذر توليد التشخيص — جرّب تاني بعد شوية." },
        { status: 502 }
      );
    }

    // الجلسة بعميل المستخدم (RLS insert own) — الأسئلة بمفتاحها service client
    // فقط (الجدول مغطى: مفيش أي سياسة للـ general role).
    const { data: session, error: sessionError } = await supabase
      .from("ai_diagnostic_sessions")
      .insert({
        user_id: user.id,
        subject_name: subjectName,
        source_lecture_ids: lectures.map((l) => l.id),
        question_count: questions.length,
        status: "in_progress",
        mode,
        duration_seconds: durationSeconds,
      })
      .select("id, subject_name, question_count, status, started_at")
      .single();

    if (sessionError || !session) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.error("ai diagnostic session insert failed:", sessionError);
      return NextResponse.json({ error: "مش قادرين نفتح جلسة التشخيص." }, { status: 500 });
    }

    const admin = createServiceClient();
    const { data: savedQuestions, error: questionsError } = await admin
      .from("ai_diagnostic_questions")
      .insert(
        questions.map((q, i) => ({
          session_id: session.id,
          user_id: user.id,
          question_number: i + 1,
          question_text: q.question,
          options: q.options,
          correct_option_index: q.correctAnswer,
          explanation: q.explanation || null,
          source_lecture_id: lectures[0]?.id ?? null,
        }))
      )
      .select("id, question_number, question_text, options");
    if (questionsError || !savedQuestions) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.error("ai diagnostic questions insert failed:", questionsError);
      return NextResponse.json(
        { error: "حصل خطأ في حفظ الأسئلة — الكريدت اترجّع. جرّب تاني." },
        { status: 500 }
      );
    }

    // ⚠️ الرد بدون correctAnswer وبدون explanation — المفتاح في السيرفر فقط.
    const clientQuestions = (savedQuestions as GeneratedQuestionRow[])
      .sort((a, b) => a.question_number - b.question_number)
      .map((q) => ({
        id: q.id,
        question_number: q.question_number,
        question_text: q.question_text,
        options: q.options,
      }));

    return NextResponse.json({
      session_id: session.id,
      subject_name: session.subject_name,
      question_count: clientQuestions.length,
      mode,
      duration_seconds: durationSeconds,
      questions: clientQuestions,
    });
  } catch (err) {
    console.error("ai diagnostic start error:", err);
    return NextResponse.json({ error: "حصل خطأ غير متوقع." }, { status: 500 });
  }
}

export const runtime = "nodejs";
