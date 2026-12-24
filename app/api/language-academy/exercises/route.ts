// app/api/language-academy/exercises/route.ts
//
// Phase 5 — Language Academy: تمارين القواعد والقراءة والاستماع.
//
//   GET  → قائمة التمارين client-safe (بلا answer/accept — نفس قاعدة
//          buildClientExercise). فلاتر: ?skill=grammar|reading|listening&level=A1..C2
//   POST → { exerciseId, choice? | text? } → تصحيح حتمي سيرفر-سايد.
//          التمـارين deterministic ⇒ **لا تستهلك كريدت AI**.
//
// الأمنية:
//   - requireUser + rate limit خفيف (الحتمية مجانة لكن الحماية من الإساءة).
//   - لا user id من body العميل — الهوية من الجلسة فقط.
//   - ⚠️ الرد للعميل فيه **correct فقط** — بلا الإجابة الصحيحة أو أي حقل
//     answer: مفتاح الإجابات سيرفر-فقط ولا يتسرب للعميل (الطالب يشوف
//     صح/غلط ويعيد المحاولة).
//   - بعد كل محاولة: سجل في language_academy_attempts (service role) ثم دليل
//     إتقان best-effort عبر record_skill_evidence (نمط lab/run) — source_id =
//     attempt id (idempotent).

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { isCefrLevel } from "@/lib/language-academy/cefr";
import {
  checkExerciseAnswer,
  LANGUAGE_EXERCISES,
  listClientExercises,
  type LanguageExerciseSkill,
} from "@/lib/language-academy/exercises";
import { buildLanguageEvidenceParams } from "@/lib/language-academy/evidence";
import {
  LANGUAGE_EXERCISE_BURST_LIMIT,
  LANGUAGE_BURST_WINDOW_MS,
} from "@/lib/language-academy/limits";

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

const SKILLS: ReadonlySet<string> = new Set(["grammar", "reading", "listening"]);

export async function GET(req: Request) {
  const { response: authError } = await requireUser("message");
  if (authError) return authError;

  const url = new URL(req.url);
  const rawSkill = url.searchParams.get("skill");
  const rawLevel = url.searchParams.get("level");
  const skill: LanguageExerciseSkill | undefined =
    rawSkill && SKILLS.has(rawSkill) ? (rawSkill as LanguageExerciseSkill) : undefined;
  const level = rawLevel && isCefrLevel(rawLevel) ? rawLevel : undefined;

  return NextResponse.json({ exercises: listClientExercises({ skill, level }) });
}

type ExerciseCheckBody = {
  exerciseId?: unknown;
  choice?: unknown;
  text?: unknown;
};

export async function POST(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `language-exercises:${user.id}`,
    LANGUAGE_EXERCISE_BURST_LIMIT,
    LANGUAGE_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as ExerciseCheckBody | null;
  const exerciseId = typeof body?.exerciseId === "string" ? body.exerciseId.slice(0, 100) : "";
  if (!exerciseId) return errorJson("تمرين غير محدد.", "INVALID_EXERCISE", 400);

  const result = checkExerciseAnswer(exerciseId, { choice: body?.choice, text: body?.text });
  if (!result) return errorJson("التمرين غير موجود.", "NOT_FOUND", 404);

  const exercise = LANGUAGE_EXERCISES.find((e) => e.id === exerciseId)!;

  // تسجيل المحاولة — service role فقط. فشل التسجيل لا يسقط نتيجة التصحيح
  // الحتمية (best-effort)، لكن الأدلة مش هتتسجل.
  let attemptId: string | null = null;
  try {
    const admin = createServiceClient();
    const { data: attemptRow, error } = await admin
      .from("language_academy_attempts")
      .insert({
        user_id: user.id,
        skill: exercise.skill,
        source_key: exercise.id,
        correct: result.correct,
        measured: true,
      })
      .select("id")
      .single();
    if (!error && attemptRow) attemptId = attemptRow.id as string;
    else if (error) console.warn("[language-academy/exercises] attempt save failed:", error.message);
  } catch (e) {
    console.warn("[language-academy/exercises] attempt save error:", (e as Error).message);
  }

  // دليل إتقان best-effort (نمط lab/run): source_id = attempt id.
  if (attemptId) {
    try {
      const evidence = buildLanguageEvidenceParams({
        userId: user.id,
        attemptId,
        skill: exercise.skill as "grammar" | "reading" | "listening",
        topic: exercise.topic,
        correct: result.correct,
      });
      if (evidence) {
        const admin = createServiceClient();
        const { error: evidenceError } = await admin.rpc("record_skill_evidence", evidence);
        if (evidenceError) {
          console.warn("[language-academy/exercises] evidence skipped:", evidenceError.message);
        } else {
          const { error: refreshError } = await admin.rpc("refresh_user_skill_mastery", {
            p_user: user.id,
          });
          if (refreshError) console.warn("[language-academy/exercises] refresh skipped:", refreshError.message);
        }
      }
    } catch (e) {
      console.warn("[language-academy/exercises] evidence wiring failed:", (e as Error).message);
    }
  }

  return NextResponse.json({
    correct: result.correct,
    attemptId,
  });
}
