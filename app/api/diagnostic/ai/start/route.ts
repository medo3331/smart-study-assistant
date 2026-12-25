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
  buildWorkspaceContentText,
  capSourceText,
  generateDiagnosticQuestions,
  generateTopicOnlyQuestions,
  resolveSimDurationSeconds,
  type DiagnosticMode,
} from "@/lib/ai/diagnostic-ai";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** أقل نص مقبول من أي مصدر — تحته مفيش أسئلة حقيقية. */
const MIN_SOURCE_CHARS = 40;

interface GeneratedQuestionRow {
  id: string;
  question_number: number;
  question_text: string;
  options: string[];
}

/** صف محاضرة كما تُقرأ — كل أعمدة المصادر الممكنة. */
interface LectureRow {
  id: string;
  title: string;
  subject: string | null;
  transcript_text: string | null;
  transcript_reviewed_text: string | null;
  summary: string | null;
  explanation: string | null;
  workspace_day_id: string | null;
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
      documentIds?: unknown;
      mode?: unknown;
      durationSeconds?: unknown;
      /** صريح من الطالب: ولّد من اسم المادة لو مفيش ملفات. */
      allowTopicOnly?: unknown;
      /** Blueprint الفاينل: عدد MCQ المُعلن من الطالب — final_sim فقط. */
      questionCount?: unknown;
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
    // عدد الأسئلة: التشخيص العادي ثابت؛ المحاكاة بتحترم Blueprint الطالب
    // (1..40 — السيرفر هو الحكم على الحدود) وبيرجع للافتراضي لو الرقم بايظ.
    let questionCount = mode === "final_sim" ? FINAL_SIM_QUESTION_COUNT : AI_DIAGNOSTIC_QUESTION_COUNT;
    if (mode === "final_sim" && typeof body?.questionCount === "number") {
      const requested = Math.floor(body.questionCount);
      if (requested >= 1 && requested <= 40) questionCount = requested;
    }

    // المحاضرات: إما ids محددة من الطالب، أو أحدث محاضراته — بتفضيل محاضرات
    // المادة نفسها لما مفيش تحديد (مفيش خلط مواد في امتحان واحد).
    // ملاحظة: مفيش شرط تفريغ صوتي هنا — شرح مساحة العمل (PDF) مصدر كامل.
    const allowTopicOnly = body?.allowTopicOnly === true;
    const requestedIds = Array.isArray(body?.lectureIds)
      ? body.lectureIds.filter(
          (id): id is string => typeof id === "string" && UUID_RE.test(id)
        )
      : [];
    // 📄 ملفات الطالب (materials — PDF/سلايدات/Word) — مصدر أسئلة بنفس قدر
    //    المحاضرات: نص المستند المفهرس في files/complete.
    const requestedDocIds = Array.isArray(body?.documentIds)
      ? body.documentIds.filter(
          (id): id is string => typeof id === "string" && UUID_RE.test(id)
        )
      : [];

    let query = supabase
      .from("lectures")
      .select(
        "id, title, subject, transcript_text, transcript_reviewed_text, summary, explanation, workspace_day_id"
      )
      .order("created_at", { ascending: false })
      .limit(40);
    if (requestedIds.length > 0) {
      query = query.in("id", requestedIds.slice(0, AI_DIAGNOSTIC_MAX_LECTURES));
    }
    const { data: lectureRows, error: lectureError } = (await query) as {
      data: LectureRow[] | null;
      error: { message: string } | null;
    };
    if (lectureError) {
      return NextResponse.json({ error: "مش قادرين نقرأ محاضراتك." }, { status: 500 });
    }

    let candidates = lectureRows ?? [];
    if (requestedIds.length === 0 && candidates.length > 0) {
      const needle = subjectName.toLowerCase();
      const matched = candidates.filter((l) =>
        (l.subject ?? "").toLowerCase().includes(needle)
      );
      if (matched.length > 0) candidates = matched;
    }

    // شرح مساحة العمل للمحاضرات اللي ليها يوم درس — نفس مصادر أسئلة الدرس.
    const workspaceDayIds = [
      ...new Set(
        candidates
          .map((l) => l.workspace_day_id)
          .filter((id): id is string => typeof id === "string" && id.length > 0)
      ),
    ];
    const contentByDay = new Map<string, string>();
    if (workspaceDayIds.length > 0) {
      const { data: contentRows } = await supabase
        .from("lesson_content")
        .select("day_id, explanation, cited_explanation, unit_explanations")
        .in("day_id", workspaceDayIds);
      for (const row of (contentRows ?? []) as Array<{
        day_id: string;
        explanation?: unknown;
        cited_explanation?: unknown;
        unit_explanations?: unknown;
      }>) {
        const text = buildWorkspaceContentText(row);
        if (text) contentByDay.set(row.day_id, text);
      }
    }

    // نص كل محاضرة بأولوية المصادر: تفريغ صوتي (المراجع أولًا) ← شرح مساحة
    // العمل ← ملخص/شرح المعالجة — وبحد أقصى لكل محاضرة.
    const lectures = candidates
      .map((l) => {
        const raw =
          (l.transcript_reviewed_text && l.transcript_reviewed_text.trim()) ||
          (l.transcript_text && l.transcript_text.trim()) ||
          (l.workspace_day_id ? contentByDay.get(l.workspace_day_id) : "") ||
          (l.summary && l.summary.trim()) ||
          (l.explanation && l.explanation.trim()) ||
          "";
        return { id: l.id, title: l.title, text: capSourceText(raw) };
      })
      .filter((l) => l.text.length > MIN_SOURCE_CHARS)
      .slice(0, AI_DIAGNOSTIC_MAX_LECTURES);

    // 📄 ملفات الطالب المختارة (materials) — نص المستند المفهرس في files/complete
    //    بنفس قدر المحاضرات: مصدر أسئلة حقيقي، مش شكل.
    if (requestedDocIds.length > 0) {
      const { data: matRows, error: matError } = await supabase
        .from("materials")
        .select("id, title, content")
        .in("id", requestedDocIds.slice(0, AI_DIAGNOSTIC_MAX_LECTURES));
      if (!matError) {
        const seenIds = new Set(lectures.map((l) => l.id));
        for (const m of (matRows ?? []) as Array<{
          id: string;
          title: string;
          content: string | null;
        }>) {
          if (lectures.length >= AI_DIAGNOSTIC_MAX_LECTURES) break;
          if (seenIds.has(m.id)) continue;
          const text = capSourceText((m.content ?? "").trim());
          if (text.length > MIN_SOURCE_CHARS) {
            lectures.push({ id: m.id, title: m.title, text });
            seenIds.add(m.id);
          }
        }
      }
    }

    // مفيش أي محتوى: إما موافقة صريحة على التوليد من اسم المادة، أو رفض ودّي
    // بيشرح البدائل (الرفع — أو زر التوليد بدون ملفات في نفس الشاشة).
    if (lectures.length === 0) {
      if (!allowTopicOnly) {
        return NextResponse.json(
          {
            error:
              "محتاجين محتوى حقيقي على الأقل عشان نبني أسئلة صادقة — المصادر اللي اخترتها لسه بيتعالج أو مفيهاش نص كفاية. ارفع محاضرة صوتية أو ملف PDF من الشاشة دي، أو ولّد من اسم المادة مباشرة (بدون ملفات — أقل دقة).",
          },
          { status: 422 }
        );
      }
      // التوليد من اسم المادة — بموافقة صريحة من الطالب.
      const guard = await guardAiAccessAndReserve(supabase, user.id, AI_DIAGNOSTIC_GUARD_MODEL_ID);
      if (!guard.ok) return guard.response;
      let questions;
      try {
        questions = await generateTopicOnlyQuestions(subjectName, questionCount);
      } catch (err) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        if (err instanceof DiagnosticGenerationError) {
          return NextResponse.json({ error: err.message }, { status: 502 });
        }
        console.error("ai diagnostic topic-only generation failed:", err);
        return NextResponse.json({ error: "تعذر توليد التشخيص — جرّب تاني بعد شوية." }, { status: 502 });
      }
      return await saveAndRespond({
        supabase,
        admin: null,
        user,
        subjectName,
        mode,
        durationSeconds,
        questions,
        lectures: [],
        source: "topic_only",
        refId: guard.refId,
      });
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
        lectures.map((l) => ({ id: l.id, title: l.title, transcriptText: l.text })),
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

    return await saveAndRespond({
      supabase,
      admin: createServiceClient(),
      user,
      subjectName,
      mode,
      durationSeconds,
      questions,
      lectures,
      source: "lectures",
      refId: guard.refId,
    });
  } catch (err) {
    console.error("ai diagnostic start error:", err);
    return NextResponse.json({ error: "حصل خطأ غير متوقع." }, { status: 500 });
  }
}

/* ---------------------------------------------------------------------- */
/* حفظ الجلسة والأسئلة والرد — مشترك بين المسارين (محاضرات / موضوع حر)     */
/* ---------------------------------------------------------------------- */

async function saveAndRespond(input: {
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"];
  /** عميل الخدمة لكتابة الأسئلة بمفتاحها — الجدول مغطى ولا يُقرأ من الكلاينت. */
  admin: ReturnType<typeof createServiceClient> | null;
  user: Awaited<ReturnType<typeof requireUser>>["user"];
  subjectName: string;
  mode: DiagnosticMode;
  durationSeconds: number | null;
  questions: import("@/lib/ai/lecture-study").Mcq[];
  lectures: Array<{ id: string; title: string; text: string }>;
  source: "lectures" | "topic_only";
  refId: string;
}): Promise<NextResponse> {
  const { supabase, user, subjectName, mode, durationSeconds, questions, lectures, source } = input;

  // الجلسة بعميل المستخدم (RLS insert own) — الأسئلة بمفتاحها service client
  // فقط (الجدول مغطى: مفيش أي سياسة للـ general role).
  const { data: session, error: sessionError } = await supabase
    .from("ai_diagnostic_sessions")
    .insert({
      user_id: user.id,
      subject_name: subjectName,
      // topic_only = مفيش ملفات — مصدر الأسئلة اسم المادة (موافقة صريحة).
      source_lecture_ids: lectures.map((l) => l.id),
      question_count: questions.length,
      status: "in_progress",
      mode,
      duration_seconds: durationSeconds,
    })
    .select("id, subject_name, question_count, status, started_at")
    .single();

  if (sessionError || !session) {
    await refundAiCreditIfNeeded(supabase, user.id, input.refId);
    console.error("ai diagnostic session insert failed:", sessionError);
    return NextResponse.json({ error: "مش قادرين نفتح جلسة التشخيص." }, { status: 500 });
  }

  const admin = input.admin ?? createServiceClient();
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
    await refundAiCreditIfNeeded(supabase, user.id, input.refId);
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
    // مصدر الأسئلة بصدق: من ملفات الطالب أو من اسم المادة (الواجهة بتوضّحه).
    source,
    questions: clientQuestions,
  });
}

export const runtime = "nodejs";
