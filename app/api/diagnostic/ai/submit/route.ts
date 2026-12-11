/* ======================================================================
   POST /api/diagnostic/ai/submit — تصحيح جلسة تشخيص AI
   ----------------------------------------------------------------------
   التصحيح كله في submit_ai_diagnostic_answers (db/173، security definer):
   الملكية من الجلسة، المفتاح يُقرأ داخل السيرفر فقط، والجلسة تتقفل مرة
   واحدة. الراوت هنا بيتحقق من شكل الطلب فقط — مفيش أي منطق تصحيح هنا.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";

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
    .select("mode, duration_seconds, started_at")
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

  return NextResponse.json({ success: true, data: { ...result, timeExceeded } });
}

export const runtime = "nodejs";
