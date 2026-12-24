// app/api/academy/mentor/route.ts
//
// Phase 4 — «المدرّس الذكي» لتصحيح أخطاء أكاديمية البرمجة.
//
//   POST { code, errorOutput?, topic? } → { hint }
//
// same patterns as the existing AI routes (lectures/[id]/ask):
//   1) requireUser + limit اندفاع (LAB_HINT_BURST_LIMIT).
//   2) مدخلات مقيّدة الطول — كود/output **بيانات غير موثوقة**.
//   3) حارس الكريدت قبل أي نداء: guardAiAccessAndReserve بسعر lab-hint.
//   4) النداء عبر runAiTask ("chat") — لا provider call مباشر خارج المسار
//      الموحّد (لا نداءات provider غير مسجّلة/غير محجوزة).
//   5) refund كامل عند أي فشل بنيوي في النداء.
//   6) الرسائل تبنيها lib/academy/mentor.ts: الكود وoutput داخل
//      untrustedEnvelope + sanitizeUntrustedContent، وبرومبت النظام يمنع
//      إخراج الحل الكامل للمبتدئين (تلميحات متدرجة فقط).

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { CURRENT_AI_MODEL } from "@/lib/ai/model-access";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { runAiTask } from "@/lib/ai/tasks/runner";
import {
  buildMentorMessages,
  MENTOR_MAX_CODE_CHARS,
  MENTOR_MAX_OUTPUT_CHARS,
  MENTOR_MAX_TOPIC_CHARS,
} from "@/lib/academy/mentor";
import { LAB_BURST_WINDOW_MS, LAB_HINT_BURST_LIMIT } from "@/lib/lab/limits";

export const maxDuration = 60;

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

type MentorBody = {
  code?: unknown;
  errorOutput?: unknown;
  topic?: unknown;
};

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `academy-mentor:${user.id}`,
    LAB_HINT_BURST_LIMIT,
    LAB_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as MentorBody | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (!code.trim()) return errorJson("اكتب كودك الأول عشان أساعدك.", "EMPTY_CODE", 400);
  if (code.length > MENTOR_MAX_CODE_CHARS) {
    return errorJson("الكود أكبر من الحد المسموح.", "CODE_TOO_LARGE", 413);
  }
  const errorOutput =
    typeof body?.errorOutput === "string" ? body.errorOutput.slice(0, MENTOR_MAX_OUTPUT_CHARS) : "";
  const topic =
    typeof body?.topic === "string" ? body.topic.slice(0, MENTOR_MAX_TOPIC_CHARS) : "";

  // حارس الكريدت — قبل أي نداء provider (سعر lab-hint من السيرفر فقط).
  const guard = await guardAiAccessAndReserve(supabase, user.id, CURRENT_AI_MODEL, {
    cost: getCreditCost("lab-hint"),
  });
  if (!guard.ok) return guard.response;

  const usage = resolveUsageRequestContext(req, user.id, { feature: "academy_mentor" });

  try {
    const result = await runAiTask("chat", {
      usage,
      messages: buildMentorMessages({ code, errorOutput, topic }),
      options: { temperature: 0.3, maxTokens: 1_024 },
    });
    const hint = result.content.trim();
    if (!hint) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson("مقدرتش أجيب تلميح دلوقتي — جرب تاني.", "EMPTY_MENTOR_RESPONSE", 502);
    }
    return NextResponse.json({ hint });
  } catch (e) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    console.warn("[academy/mentor] provider failure:", (e as Error).message);
    return errorJson("خدمة المدرّس غير متاحة دلوقتي — جرب التلميحات المتاحة أو حاول بعد قليل.", "MENTOR_FAILED", 502);
  }
}
