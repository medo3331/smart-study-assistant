/* ======================================================================
   POST /api/diagnostic/ai/submit — تصحيح جلسة تشخيص AI
   ----------------------------------------------------------------------
   التصحيح كله في submit_ai_diagnostic_answers (db/173، security definer):
   الملكية من الجلسة، المفتاح يُقرأ داخل السيرفر فقط، والجلسة تتقفل مرة
   واحدة. الراوت هنا بيتحقق من شكل الطلب فقط — مفيش أي منطق تصحيح هنا.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { fetchSurvivalPlans, todayISO } from "@/lib/exam-plans";
import {
  weakLecturesFromBreakdown,
  normalizeSubjectKey,
} from "@/lib/final-survival";
import { reorderByWeakLectures } from "@/lib/exam-plan-replanner";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface DbError {
  code?: string;
  message?: string;
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit("ai-diag-submit:" + user.id, 20, 60_000, "message");
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as {
    sessionId?: unknown;
    answers?: unknown;
  } | null;

  const sessionId = typeof body?.sessionId === "string" && UUID_RE.test(body.sessionId)
    ? body.sessionId
    : "";
  if (!sessionId) {
    return NextResponse.json({ error: "معرّف الجلسة غير صالح." }, { status: 400 });
  }

  // شكل الإجابات — نفس العقد اللي الـRPC بيفرضه: {question_id, selected_option_index}.
  // أي is_correct/correct_option_index من الكلاينت بيتحرق: الـRPC مش بيقراهم.
  if (!Array.isArray(body?.answers) || body.answers.length === 0) {
    return NextResponse.json({ error: "الإجابات ناقصة." }, { status: 400 });
  }
  const answers: Array<{ question_id: string; selected_option_index: number }> = [];
  for (const raw of body.answers) {
    if (typeof raw !== "object" || raw === null) continue;
    const a = raw as { question_id?: unknown; selected_option_index?: unknown };
    if (
      typeof a.question_id === "string" &&
      UUID_RE.test(a.question_id) &&
      typeof a.selected_option_index === "number" &&
      Number.isInteger(a.selected_option_index) &&
      a.selected_option_index >= 0 &&
      a.selected_option_index <= 3
    ) {
      answers.push({
        question_id: a.question_id,
        selected_option_index: a.selected_option_index,
      });
    }
  }
  if (answers.length === 0) {
    return NextResponse.json({ error: "مفيش إجابات صالحة." }, { status: 400 });
  }

  // ⏱️ وضع ليلة الامتحان (db/174): القراءة قبل الـRPC — الجلسة بتتقفل فيه.
  // الإنفورسمنت لين: الوقت الزايد مابيرفضش التصحيح، بس بيبقى صادق في النتيجة.
  const { data: sessionRow } = await supabase
    .from("ai_diagnostic_sessions")
    .select("mode, duration_seconds, started_at, subject_name")
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();

  const { data, error } = await supabase.rpc("submit_ai_diagnostic_answers", {
    p_session_id: sessionId,
    p_answers: answers,
  });

  if (error) {
    const dbError = error as DbError;
    switch (dbError.code) {
      case "P0002": // no_data_found
        return NextResponse.json(
          { error: "الجلسة مش موجودة أو مش بتاعتك." },
          { status: 404 }
        );
      case "55000": // object_not_in_prerequisite_state
        return NextResponse.json({ error: "الجلسة اتقفلت قبل كده." }, { status: 409 });
      case "22023": // invalid_parameter_value
        return NextResponse.json({ error: "شكل الإجابات مش صحيح." }, { status: 400 });
      default:
        console.error("ai diagnostic submit rpc error:", dbError.message);
        return NextResponse.json({ error: "تعذر التصحيح — جرّب تاني." }, { status: 500 });
    }
  }

  const result = data as {
    score: number;
    total: number;
    score_percentage: number;
    correct_count: number;
    wrong_count: number;
    breakdown: Array<{ question_id: string; selected_option_index: number; is_correct: boolean }>;
  } | null;

  if (!result || typeof result.score !== "number") {
    return NextResponse.json({ error: "رد التصحيح غير متوقع." }, { status: 500 });
  }

  // 🧠 Phase 3 — دليل مهارة من تشخيص AI (نوع diagnostic في skill_evidence):
  // الدرجة من الـRPC المصحّح سيرفر-سايد والموضوع من الجلسة (subject_name) —
  // مفيش حاجة من العميل. وضع final_sim محاكاة امتحان مش تشخيص نظيف ⇒ لا دليل.
  // ⚠️ best-effort: فشل الدليل مايوقفش تسليم النتيجة.
  const diagMode = (sessionRow as { mode?: string | null } | null)?.mode;
  if (diagMode === "diagnostic" && result.total > 0) {
    const evidenceTopic = (sessionRow as { subject_name?: string | null } | null)?.subject_name?.trim();
    if (evidenceTopic) {
      try {
        const admin = createServiceClient();
        await admin.rpc("record_skill_evidence", {
          p_user: user.id,
          p_evidence_type: "diagnostic",
          p_source_id: sessionId,
          p_topic: evidenceTopic,
          p_attempts: result.total,
          p_correct: result.correct_count,
        });
        await admin.rpc("refresh_user_skill_mastery", { p_user: user.id });
      } catch (e) {
        console.warn("ai diagnostic skill evidence failed (متجاهَل):", e);
      }
    }
  }

  // ⏱️ المحاكاة النهائية: هل تسليم الطالب عدّى المدة + سماحية دقيقة؟
  let timeExceeded = false;
  if (
    (sessionRow as { mode?: string } | null)?.mode === "final_sim" &&
    typeof (sessionRow as { duration_seconds?: number | null }).duration_seconds === "number" &&
    typeof (sessionRow as { started_at?: string | null }).started_at === "string"
  ) {
    const duration = (sessionRow as { duration_seconds: number }).duration_seconds;
    const startedMs = Date.parse((sessionRow as { started_at: string }).started_at);
    if (Number.isFinite(startedMs) && duration > 0) {
      timeExceeded = (Date.now() - startedMs) / 1000 > duration + 60;
    }
  }

  // 🔗 ربط التشخيص بالخطة التلقائية: دقة كل محاضرة من الـbreakdown ⇒
  // المحاضرات الضعيفة (<60%) ⇒ تقديم أيامها في خطة مادتها النشطة.
  // الفشل هنا **مش بيفشل التصحيح** — النتيجة بتوصل مع warning صادق.
  let planUpdated = false;
  let planReasons: Array<{ topic: string; message: string }> = [];
  let planWarning: string | null = null;

  const subjectName = (sessionRow as { subject_name?: string | null } | null)?.subject_name;
  if (typeof subjectName === "string" && subjectName.trim() && result.breakdown.length > 0) {
    try {
      // ١) مصدر كل سؤال — الجدول مغطى (مفيش RLS) فالقراءة بعميل الخدمة.
      const admin = createServiceClient();
      const { data: questionRows } = await admin
        .from("ai_diagnostic_questions")
        .select("id, source_lecture_id")
        .eq("session_id", sessionId);
      const questionRefs = ((questionRows ?? []) as Array<{
        id: string;
        source_lecture_id: string | null;
      }>).map((q) => ({ questionId: q.id, lectureId: q.source_lecture_id }));

      const weak = weakLecturesFromBreakdown(questionRefs, result.breakdown);
      if (weak.length > 0) {
        // ٢) خطة المادة النشطة — المطابقة بالمفتاح المطبّع (أسماء نص حر).
        const today = todayISO();
        const plansResult = await fetchSurvivalPlans(supabase, user.id, today);
        const plan = plansResult.error
          ? null
          : plansResult.data.find(
              (p) => normalizeSubjectKey(p.subject) === normalizeSubjectKey(subjectName)
            );

        if (plan && plan.days.length > 0) {
          // ٣) عناوين المحاضرات الضعيفة للسبب المقروء.
          const { data: lectureRows } = await supabase
            .from("lectures")
            .select("id, title")
            .in("id", weak.map((w) => w.lectureId));
          const titleByLecture = new Map(
            ((lectureRows ?? []) as Array<{ id: string; title: string }>).map((l) => [l.id, l.title])
          );
          const weakLectureRefs = weak.map((w) => ({
            lectureId: w.lectureId,
            title: titleByLecture.get(w.lectureId) ?? "محاضرة",
            accuracy: w.accuracy,
          }));

          // ٤) الـreplanner البحت ثم الكاتب الذري (نفس عقد الرسمي).
          const replan = reorderByWeakLectures({ days: plan.days }, weakLectureRefs, today);
          if (replan.changed) {
            const existingIds = new Set(plan.days.map((d) => d.id));
            const { error: applyError } = await supabase.rpc("apply_exam_plan_replan", {
              p_plan_id: plan.id,
              p_days: replan.days.map((d) => ({
                id: existingIds.has(d.id) ? d.id : null,
                day_number: d.dayNumber,
                study_date: d.studyDate,
                kind: d.kind,
                title: d.title,
                description: d.description,
              })),
            });
            if (applyError) {
              planWarning = "نتيجة التشخيص اتسجلت بس الخطة ماتحدّثتش. جرب تاني.";
            } else {
              planUpdated = true;
              planReasons = replan.reasons.map((r) => ({ topic: r.topic, message: r.message }));
            }
          }
        }
      }
    } catch (planErr) {
      console.error("ai diagnostic plan linkage failed:", planErr);
      planWarning = "نتيجة التشخيص اتسجلت بس تعديل الخطة اتعطّل.";
    }
  }

  return NextResponse.json({
    success: true,
    data: { ...result, timeExceeded, plan_updated: planUpdated, plan_reasons: planReasons },
    ...(planWarning ? { warning: planWarning } : {}),
  });
}

export const runtime = "nodejs";
