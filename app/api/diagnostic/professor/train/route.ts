/* ======================================================================
   POST /api/diagnostic/professor/train — تدريب بنمط الدكتور
   ----------------------------------------------------------------------
   البروفايل (تحليل نمط الدكتور) + محاضرات الطالب ⇒ أسئلة جديدة بنفس
   النمط من محتوى المحاضرات الحقيقي. الجلسة mode='professor_style'
   مربوطة بالبروفايل، والتصحيح على نفس RPC التشخيص (db/173).
   مفتاح الإجابة يفضل في السيرفر — الرد بدون correctAnswer.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import {
  PROFESSOR_GUARD_MODEL_ID,
  generateProfessorStyleQuestions,
  type ProfessorStyleSummary,
} from "@/lib/ai/professor-style";
import { AI_DIAGNOSTIC_MAX_LECTURES, DiagnosticGenerationError } from "@/lib/ai/diagnostic-ai";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ProfileRow {
  id: string;
  subject_name: string;
  title: string;
  style_summary: ProfessorStyleSummary;
}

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

    const limited = await checkRateLimit("prof-train:" + user.id, 5, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as {
      profileId?: unknown;
      lectureIds?: unknown;
      documentIds?: unknown;
    } | null;

    const profileId =
      typeof body?.profileId === "string" && UUID_RE.test(body.profileId) ? body.profileId : "";
    if (!profileId) {
      return NextResponse.json({ error: "معرّف التحليل غير صالح." }, { status: 400 });
    }
    const requestedIds = Array.isArray(body?.lectureIds)
      ? body.lectureIds.filter(
          (id): id is string => typeof id === "string" && UUID_RE.test(id)
        )
      : [];
    // 📄 ملفات الطالب (materials) — مصدر أسئلة بنفس قدر المحاضرات.
    const requestedDocIds = Array.isArray(body?.documentIds)
      ? body.documentIds.filter(
          (id): id is string => typeof id === "string" && UUID_RE.test(id)
        )
      : [];
    if (requestedIds.length === 0 && requestedDocIds.length === 0) {
      return NextResponse.json({ error: "اختار محاضرة أو ملف واحد على الأقل." }, { status: 400 });
    }

    // البروفايل بعميل المستخدم تحت RLS — ملف تحليل حد تاني ⇒ 404.
    const { data: profile } = (await supabase
      .from("professor_exam_profiles")
      .select("id, subject_name, title, style_summary")
      .eq("id", profileId)
      .maybeSingle()) as { data: ProfileRow | null };

    if (!profile || !profile.style_summary) {
      return NextResponse.json({ error: "التحليل مش موجود أو مش بتاعتك." }, { status: 404 });
    }

    // المحاضرات تحت RLS — وبنطلب تفريغ نصي فعلًا.
    // لو مفيش محاضرات مطلوبة، بنعدّي على مسار الملفات مباشرة.
    let lectures: Array<{ id: string; title: string; transcript_text: string }> = [];
    if (requestedIds.length > 0) {
      const { data: lectureRows } = (await supabase
        .from("lectures")
        .select("id, title, transcript_text")
        .in("id", requestedIds.slice(0, AI_DIAGNOSTIC_MAX_LECTURES))
        .neq("transcript_text", "")
        .limit(AI_DIAGNOSTIC_MAX_LECTURES)) as {
        data: Array<{ id: string; title: string; transcript_text: string | null }> | null;
      };

      lectures = (lectureRows ?? [])
        .filter(
          (l): l is { id: string; title: string; transcript_text: string } =>
            Boolean(l.transcript_text && l.transcript_text.trim().length > 40)
        )
        .slice(0, AI_DIAGNOSTIC_MAX_LECTURES);
    }

    // 📄 ملفات مختارة — نص المستند المفهرس في files/complete.
    if (requestedDocIds.length > 0 && lectures.length < AI_DIAGNOSTIC_MAX_LECTURES) {
      const { data: matRows } = (await supabase
        .from("materials")
        .select("id, title, content")
        .in("id", requestedDocIds.slice(0, AI_DIAGNOSTIC_MAX_LECTURES))
        .limit(AI_DIAGNOSTIC_MAX_LECTURES)) as {
        data: Array<{ id: string; title: string; content: string | null }> | null;
      };
      const seenIds = new Set(lectures.map((l) => l.id));
      for (const m of matRows ?? []) {
        if (lectures.length >= AI_DIAGNOSTIC_MAX_LECTURES) break;
        if (seenIds.has(m.id)) continue;
        const text = (m.content ?? "").trim();
        if (text.length > 40) {
          lectures.push({ id: m.id, title: m.title, transcript_text: text });
          seenIds.add(m.id);
        }
      }
    }

    if (lectures.length === 0) {
      return NextResponse.json(
        {
          error:
            "المصادر اللي اخترتها مفيهاش نص كفاية — ارفع محاضرة صوتية أو ملف PDF الأول عشان نبني أسئلة من محتواها الحقيقي.",
        },
        { status: 422 }
      );
    }

    // حارس الكروت — قبل أي نداء للموديل.
    const guard = await guardAiAccessAndReserve(supabase, user.id, PROFESSOR_GUARD_MODEL_ID);
    if (!guard.ok) {
      return guard.response;
    }

    let questions;
    try {
      questions = await generateProfessorStyleQuestions(
        profile.subject_name,
        lectures.map((l) => ({ id: l.id, title: l.title, transcriptText: l.transcript_text })),
        profile.style_summary
      );
    } catch (err) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      if (err instanceof DiagnosticGenerationError) {
        return NextResponse.json({ error: err.message }, { status: 502 });
      }
      console.error("professor train generation failed:", err);
      return NextResponse.json(
        { error: "تعذر توليد التدريب — جرّب تاني بعد شوية." },
        { status: 502 }
      );
    }

    const { data: session, error: sessionError } = await supabase
      .from("ai_diagnostic_sessions")
      .insert({
        user_id: user.id,
        subject_name: profile.subject_name,
        source_lecture_ids: lectures.map((l) => l.id),
        question_count: questions.length,
        status: "in_progress",
        mode: "professor_style",
        profile_id: profile.id,
      })
      .select("id, subject_name, question_count, status, started_at")
      .single();

    if (sessionError || !session) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.error("professor session insert failed:", sessionError);
      return NextResponse.json({ error: "مش قادرين نفتح جلسة التدريب." }, { status: 500 });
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
      console.error("professor questions insert failed:", questionsError);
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
      profile_title: profile.title,
      questions: clientQuestions,
    });
  } catch (err) {
    console.error("professor train error:", err);
    return NextResponse.json({ error: "حصل خطأ غير متوقع." }, { status: 500 });
  }
}

export const runtime = "nodejs";
