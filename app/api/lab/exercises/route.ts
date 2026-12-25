// app/api/lab/exercises/route.ts
//
// Phase 8 — قائمة/تمرين واحد بصيغة client-safe.
//
// القاعدة: الرد يمر حصرًا عبر buildClientExercise — بلا test_cases
// وبلا نصوص تلميحات (الأعداد فقط). الفلاتر مقيّدة بـ allowlists.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import {
  buildClientExercise,
  clampDifficulty,
  getLabExerciseSafe,
  isValidDomain,
  isValidExerciseId,
  isValidLanguage,
  listLabExercises,
} from "@/lib/lab/exercises";

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export async function GET(req: Request) {
  const { supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  const domain = url.searchParams.get("domain");
  const topic = url.searchParams.get("topic");
  const q = url.searchParams.get("q");
  const language = url.searchParams.get("language");
  const difficulty = clampDifficulty(url.searchParams.get("difficulty"));

  // تمرين واحد — بالأعمدة الآمنة فقط (عميل المستخدم لا يقرأ test_cases/hints).
  if (id) {
    if (!isValidExerciseId(id)) return errorJson("معرّف التمرين غير صالح.", "INVALID_EXERCISE_ID", 400);
    const row = await getLabExerciseSafe(supabase, id);
    if (!row) return errorJson("التمرين مش موجود.", "EXERCISE_NOT_FOUND", 404);
    return NextResponse.json({ exercise: buildClientExercise(row) });
  }

  // قائمة بفلاتر مقيّدة — أي قيمة خارج الـ allowlist تُساقط (لا 400 صارم:
  // الفلترة مسألة عرض، والسقوط هو السلوك الآمن).
  const exercises = await listLabExercises(supabase, {
    domain: isValidDomain(domain) ? domain : null,
    language: isValidLanguage(language) ? language : null,
    difficulty,
    topic: typeof topic === "string" && topic.trim() ? topic.trim() : null,
    q: typeof q === "string" && q.trim() ? q.trim() : null,
  });

  return NextResponse.json({ exercises });
}
