// app/api/lab/hint/route.ts
//
// Phase 8 — تلميحات متدرجة من المخزن (قوالب سيرفر-فقط).
//
// القواعد:
//   - التلميحات تُقدَّم مستوى-مستوى: المستوى N متاح فقط بعد N-1 (البوابة
//     تُقرأ من lab_attempts.hints_used للمحاولة، أو المستوى 1 بلا محاولة).
//   - **لا LLM في هذه الجولة** — نصوص القوالب من lab_exercises.hints فقط.
//     نفادها ⇒ HINTS_EXHAUSTED لطيف (مسار LLM fallback مسعّر بـ
//     CREDIT_COSTS["lab-hint"]=1 — مؤجل وموثق، لا يُخصم شيء الآن).
//   - التلميح مجاني (قوالب مخزنة) — الوثائق في تقرير الجولة.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { getLabExerciseForRun, getHintAtLevel, isValidExerciseId } from "@/lib/lab/exercises";
import { LAB_BURST_WINDOW_MS, LAB_ERRORS, LAB_HINT_BURST_LIMIT, LAB_LIMITS } from "@/lib/lab/limits";

type HintBody = {
  exerciseId?: unknown;
  hintLevel?: unknown;
  attemptId?: unknown;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`lab-hint:${user.id}`, LAB_HINT_BURST_LIMIT, LAB_BURST_WINDOW_MS, "message");
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as HintBody | null;
  const exerciseId = typeof body?.exerciseId === "string" ? body.exerciseId : "";
  const attemptId = typeof body?.attemptId === "string" ? body.attemptId : "";
  const rawLevel = typeof body?.hintLevel === "number" ? Math.floor(body.hintLevel) : NaN;

  if (!isValidExerciseId(exerciseId)) {
    return errorJson("معرّف التمرين غير صالح.", "INVALID_EXERCISE_ID", 400);
  }
  if (!Number.isInteger(rawLevel) || rawLevel < 1 || rawLevel > LAB_LIMITS.maxHints) {
    return errorJson("مستوى التلميح غير صالح.", "INVALID_HINT_LEVEL", 400);
  }

  // التمرين كاملًا — hints/test_cases سيرفر-فقط، و**service role حصرًا** بعد
  // المنح العمودي (Phase 4 M1): عميل المستخدم لا يقرأ هذه الأعمدة.
  const exercise = await getLabExerciseForRun(createServiceClient(), exerciseId);
  if (!exercise || (exercise.user_id && exercise.user_id !== user.id)) {
    return errorJson(LAB_ERRORS.NOT_FOUND, "EXERCISE_NOT_FOUND", 404);
  }

  const hintsTotal = Array.isArray(exercise.hints) ? exercise.hints.length : 0;
  if (hintsTotal === 0) return errorJson(LAB_ERRORS.HINTS_EXHAUSTED, "HINTS_EXHAUSTED", 404);

  let usedBefore = 0;
  let hasAttempt = false;

  if (attemptId) {
    if (!UUID_RE.test(attemptId)) return errorJson("معرّف المحاولة غير صالح.", "INVALID_ATTEMPT_ID", 400);
    const { data: attempt } = await supabase
      .from("lab_attempts")
      .select("id, hints_used")
      .eq("id", attemptId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!attempt) return errorJson("المحاولة مش موجودة.", "ATTEMPT_NOT_FOUND", 404);
    usedBefore = typeof attempt.hints_used === "number" ? attempt.hints_used : 0;
    hasAttempt = true;
  }

  // البوابة التدرجية: مستوى جديد = usedBefore + 1 كحد أقصى. إعادة قراءة
  // مستوى سابق مسموحة (مجانية). بلا محاولة: المستوى 1 فقط.
  const maxAllowed = hasAttempt ? usedBefore + 1 : 1;
  if (rawLevel > maxAllowed) {
    return errorJson(
      "لازم تطلب التلميحات بالترتيب — المستوى اللي قبله الأول.",
      "HINT_LEVEL_LOCKED",
      409,
    );
  }

  const hint = getHintAtLevel(exercise, rawLevel);
  if (!hint) return errorJson(LAB_ERRORS.HINTS_EXHAUSTED, "HINTS_EXHAUSTED", 404);

  // تحديث العداد على المحاولة (أدلة الصعوبة تغذي Phase 9: hints_used).
  // عبر service role — سياسات الكتابة للعملاء مرفوضة على lab_attempts.
  if (hasAttempt && rawLevel > usedBefore) {
    await createServiceClient()
      .from("lab_attempts")
      .update({ hints_used: rawLevel })
      .eq("id", attemptId)
      .eq("user_id", user.id);
  }

  return NextResponse.json({
    level: rawLevel,
    total: hintsTotal,
    hasMore: rawLevel < hintsTotal,
    hint,
  });
}
