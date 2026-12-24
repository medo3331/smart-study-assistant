// app/api/language-academy/speaking/route.ts
//
// Phase 5 — Language Academy: تدريبات التحدث المتدرجة (تصحيح حتمي).
//
//   POST { phraseId, transcript } → { score, passed, expected, transcript }
//
// المسار uses السبسترايت الحالي فقط: العميل يحصل على التفريغ من
// /api/voice/transcribe (بعد جعلها واعية باللغة ar/en) أو من useMic، ثم
// يرسل النص هنا. هذا الراوت يقيس **المطابقة النصية** حتميًا — بلا LLM وبلا
// كريدت AI، وبلا pipeline صوت جديد.
//
// الأمنية:
//   - requireUser + rate limit.
//   - لا user id من body العميل — الهوية من الجلسة فقط.
//   - phraseId يجب أن exist في بنك SPEAKING_PHRASES.
//   - بعد كل محاولة: سجل في language_academy_attempts + دليل إتقان
//     best-effort (topic = speaking:drill — source_id = attempt id).

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { isCefrLevel } from "@/lib/language-academy/cefr";
import { listClientSpeakingPhrases, scoreSpeakingTranscript } from "@/lib/language-academy/speaking";
import { buildLanguageEvidenceParams } from "@/lib/language-academy/evidence";
import {
  LANGUAGE_SPEAK_BURST_LIMIT,
  LANGUAGE_BURST_WINDOW_MS,
  LANGUAGE_TRANSCRIPT_MAX_CHARS,
} from "@/lib/language-academy/limits";

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

/** GET → جمل التحدث client-safe (كل الحقول مادة تعلّم، لا سر). ?level=A1..C2 اختياري. */
export async function GET(req: Request) {
  const { response: authError } = await requireUser("message");
  if (authError) return authError;

  const url = new URL(req.url);
  const rawLevel = url.searchParams.get("level");
  const level = rawLevel && isCefrLevel(rawLevel) ? rawLevel : undefined;
  return NextResponse.json({ phrases: listClientSpeakingPhrases(level) });
}

type SpeakingBody = {
  phraseId?: unknown;
  transcript?: unknown;
};

export async function POST(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `language-speaking:${user.id}`,
    LANGUAGE_SPEAK_BURST_LIMIT,
    LANGUAGE_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as SpeakingBody | null;
  const phraseId = typeof body?.phraseId === "string" ? body.phraseId.slice(0, 100) : "";
  const transcript =
    typeof body?.transcript === "string" ? body.transcript.slice(0, LANGUAGE_TRANSCRIPT_MAX_CHARS) : "";
  if (!phraseId) return errorJson("جملة غير محددة.", "INVALID_PHRASE", 400);
  if (!transcript.trim()) return errorJson("مفيش تفريغ مرسل — سجّل كلامك الأول.", "EMPTY_TRANSCRIPT", 400);

  const result = scoreSpeakingTranscript(phraseId, transcript);
  if (!result) return errorJson("الجملة غير موجودة.", "NOT_FOUND", 404);

  // تسجيل المحاولة — service role فقط.
  let attemptId: string | null = null;
  try {
    const admin = createServiceClient();
    const { data: attemptRow, error } = await admin
      .from("language_academy_attempts")
      .insert({
        user_id: user.id,
        skill: "speaking",
        source_key: phraseId,
        correct: result.passed,
        measured: true,
      })
      .select("id")
      .single();
    if (!error && attemptRow) attemptId = attemptRow.id as string;
    else if (error) console.warn("[language-academy/speaking] attempt save failed:", error.message);
  } catch (e) {
    console.warn("[language-academy/speaking] attempt save error:", (e as Error).message);
  }

  // دليل إتقان best-effort (نمط lab/run): topic موحّد speaking:drill.
  if (attemptId) {
    try {
      const evidence = buildLanguageEvidenceParams({
        userId: user.id,
        attemptId,
        skill: "speaking",
        topic: "drill",
        correct: result.passed,
      });
      if (evidence) {
        const admin = createServiceClient();
        const { error: evidenceError } = await admin.rpc("record_skill_evidence", evidence);
        if (evidenceError) {
          console.warn("[language-academy/speaking] evidence skipped:", evidenceError.message);
        } else {
          const { error: refreshError } = await admin.rpc("refresh_user_skill_mastery", {
            p_user: user.id,
          });
          if (refreshError) console.warn("[language-academy/speaking] refresh skipped:", refreshError.message);
        }
      }
    } catch (e) {
      console.warn("[language-academy/speaking] evidence wiring failed:", (e as Error).message);
    }
  }

  return NextResponse.json({ ...result, attemptId });
}
