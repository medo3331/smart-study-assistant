// app/api/language-academy/writing/route.ts
//
// Phase 5 — Language Academy: تصحيح الكتابة بالذكاء الاصطناعي.
//
//   POST { text } → { correction }
//
// same patterns as app/api/academy/mentor/route.ts:
//   1) requireUser + حد اندفاع (AI مدفوع).
//   2) مدخلات مقيّدة الطول — نص الطالب **بيانات غير موثوقة**.
//   3) حارس الكريدت قبل أي نداء: guardAiAccessAndReserve بسعر
//      "language-writing-correction" (من السيرفر فقط).
//   4) النداء عبر runAiTask ("chat") — لا provider call مباشر.
//   5) refund كامل عند أي فشل بنيوي في النداء.
//   6) الرسائل تبنيها lib/language-academy/correction.ts: النص داخل
//      untrustedEnvelope + sanitizeUntrustedContent.
//   7) تسجيل المحاولة (skill=writing, measured=false) best-effort — بلا درجة
//      حتمية، فلا تُسجَّل كدليل إتقان ولا نسبة تقدم مخترَعة.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { CURRENT_AI_MODEL } from "@/lib/ai/model-access";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { runAiTask } from "@/lib/ai/tasks/runner";
import { isCefrLevel, isLanguageGoal, type CefrLevel, type LanguageGoal } from "@/lib/language-academy/cefr";
import {
  buildWritingCorrectionMessages,
  WRITING_MAX_TEXT_CHARS,
  WRITING_MIN_TEXT_CHARS,
} from "@/lib/language-academy/correction";
import { LANGUAGE_WRITE_BURST_LIMIT, LANGUAGE_BURST_WINDOW_MS } from "@/lib/language-academy/limits";

export const maxDuration = 60;

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

type WritingBody = {
  text?: unknown;
};

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `language-writing:${user.id}`,
    LANGUAGE_WRITE_BURST_LIMIT,
    LANGUAGE_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as WritingBody | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return errorJson("اكتب نصك بالإنجليزية الأول عشان أساعدك.", "EMPTY_TEXT", 400);
  if (text.length < WRITING_MIN_TEXT_CHARS) {
    return errorJson("النص قصير أوي — اكتب جملة أو جملتين على الأقل.", "TEXT_TOO_SHORT", 400);
  }
  if (text.length > WRITING_MAX_TEXT_CHARS) {
    return errorJson("النص أكبر من الحد المسموح (2000 حرف).", "TEXT_TOO_LARGE", 413);
  }

  // مستوى/هدف الطالب من ملفه المحفوظ (owner-scoped قراءة) — افتراضي A1/general.
  let level: CefrLevel = "A1";
  let goal: LanguageGoal = "general";
  try {
    const { data: profile } = await supabase
      .from("language_academy_profiles")
      .select("cefr_level, goal")
      .eq("user_id", user.id)
      .maybeSingle();
    if (profile && isCefrLevel(profile.cefr_level)) level = profile.cefr_level;
    if (profile && isLanguageGoal(profile.goal)) goal = profile.goal;
  } catch {
    // قراءة الملف اختيارية للتخصيص — لا تسقط التصحيح.
  }

  // حارس الكريدت — قبل أي نداء provider (سعر السيرفر فقط).
  const guard = await guardAiAccessAndReserve(supabase, user.id, CURRENT_AI_MODEL, {
    cost: getCreditCost("language-writing-correction"),
  });
  if (!guard.ok) return guard.response;

  const usage = resolveUsageRequestContext(req, user.id, { feature: "language_writing_correction" });

  try {
    const result = await runAiTask("chat", {
      usage,
      messages: buildWritingCorrectionMessages({ text, level, goal }),
      options: { temperature: 0.3, maxTokens: 1_500 },
    });
    const correction = result.content.trim();
    if (!correction) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson("مقدرتش أجيب تصحيح دلوقتي — جرب تاني.", "EMPTY_CORRECTION_RESPONSE", 502);
    }

    // تسجيل المحاولة best-effort (measured=false — بلا درجة حتمية).
    try {
      await createServiceClient()
        .from("language_academy_attempts")
        .insert({
          user_id: user.id,
          skill: "writing",
          source_key: "writing-correction",
          correct: null,
          measured: false,
        });
    } catch (e) {
      console.warn("[language-academy/writing] attempt log failed:", (e as Error).message);
    }

    return NextResponse.json({ correction });
  } catch (e) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    console.warn("[language-academy/writing] provider failure:", (e as Error).message);
    return errorJson(
      "خدمة تصحيح الكتابة غير متاحة دلوقتي — جرب بعد قليل.",
      "WRITING_CORRECTION_FAILED",
      502,
    );
  }
}
