/* ======================================================================
   🎯 POST /api/exam-prep/parse — تحديد الامتحان بالكلام الحر
   ----------------------------------------------------------------------
   الطالب يكتب وصفه بحرية («امتحان تحليل يوم 15 يناير عايز 85% عندي 12
   محاضرة») — الموديل يستخرج الحقول، والتحقق النهائي في الكود
   (lib/exam-parse.ts: ممنوع التخمين — الحقل الناقص null).

   الكريدت: cost 1 (نداء موديل سريع واحد — GROQ fast). فشل الاستخراج
   لا يكسر المعالج — الواجهة بتكمل بالأسئلة خطوة-بخطوة زي ما هي.
   ====================================================================== */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import Groq from "groq-sdk";

import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { recordDirectProviderAttempt, startProviderAttempt } from "@/lib/ai/direct-provider-usage";
import { GROQ_MODELS } from "@/lib/ai-config";
import {
  EXAM_PARSE_SYSTEM_PROMPT,
  missingExamFields,
  parseExamFields,
} from "@/lib/exam-parse";

const MAX_TEXT = 1500;

export async function POST(req: Request) {
  let guard: any = null;
  let userId = "";
  let supabase: any = null;
  try {
    const { user, supabase: sb, response: authError } = await requireUser("success");
    supabase = sb;
    if (authError) return authError;
    userId = user?.id ?? "";

    const limited = await checkRateLimit(`exam-parse:${userId}`, 10, 60_000, "success");
    if (limited) return limited;

    guard = await guardAiAccessAndReserve(supabase, userId, GROQ_MODELS.fast, { cost: 1 });
    if (!guard.ok) return guard.response;

    const body = await req.json().catch(() => null);
    const text = clampText((body as { text?: unknown })?.text, MAX_TEXT);
    if (!text || text.trim().length < 5) {
      await refundAiCreditIfNeeded(supabase, userId, (guard as any)?.refId ?? "");
      return NextResponse.json({ success: false, error: "اكتب وصف امتحانك الأول — مثال: امتحان تحليل يوم 15 يناير عايز 85%." }, { status: 400 });
    }

    const rawKeys = [
      process.env.GROQ_API_KEY_1,
      process.env.GROQ_API_KEY_2,
      process.env.GROQ_API_KEY_3,
      process.env.GROQ_API_KEY,
    ];
    const apiKeys = Array.from(
      new Set(rawKeys.map((k) => k?.trim()).filter((k): k is string => !!k && k.length > 0))
    );
    if (apiKeys.length === 0) {
      console.error("exam-parse: مفيش أي GROQ_API_KEY معرف");
      await refundAiCreditIfNeeded(supabase, userId, (guard as any)?.refId ?? "");
      return NextResponse.json({ success: false, error: "الخدمة غير متاحة حالياً." }, { status: 503 });
    }

    // سياق التاريخ الحالي — عشان استنتاج سنة التاريخ غير المذكورة.
    const today = new Date().toISOString().slice(0, 10);

    // 🧳 C4 (shadow): الهوية بتتكتب مرة واحدة لكل الطلب المنطقي.
    const usage = resolveUsageRequestContext(req, userId, { feature: "exam_parse" });
    let attemptNo = 0;

    let rawContent = "";
    for (const apiKey of apiKeys) {
      const doneMs = startProviderAttempt();
      try {
        const groq = new Groq({ apiKey });
        const completion = await groq.chat.completions.create({
          model: GROQ_MODELS.fast,
          messages: [
            { role: "system", content: `${EXAM_PARSE_SYSTEM_PROMPT}\nتاريخ اليوم: ${today}.` },
            { role: "user", content: text },
          ],
          response_format: { type: "json_object" },
          temperature: 0,
          max_tokens: 400,
        });
        rawContent = completion.choices[0]?.message?.content || "";
        await recordDirectProviderAttempt({
          usage, feature: "exam_parse", attemptNo: attemptNo++, provider: "groq",
          model: GROQ_MODELS.fast,
          status: rawContent ? "completed" : "failed_after_response",
          promptTokens: completion.usage?.prompt_tokens,
          completionTokens: completion.usage?.completion_tokens,
          latencyMs: doneMs(),
        });
        if (rawContent) break;
      } catch {
        await recordDirectProviderAttempt({
          usage, feature: "exam_parse", attemptNo: attemptNo++, provider: "groq",
          model: GROQ_MODELS.fast, status: "failed_no_response", latencyMs: doneMs(),
        });
        console.warn("exam-parse: فشل مفتاح، بنجرّب اللي بعده");
        continue;
      }
    }

    // حتى لو الاستخراج فشل بالكامل — نجاح بالحقول الفارغة والمعالج يكمل بالأسئلة.
    let fields = parseExamFields(null);
    if (rawContent) {
      try {
        fields = parseExamFields(JSON.parse(rawContent));
      } catch {
        console.warn("exam-parse: JSON غير صالح من الموديل — بنرجّع حقول فارغة");
      }
    }
    const missing = missingExamFields(fields);

    return NextResponse.json({
      success: true,
      data: { fields, missing, understood: fields.subject !== null || fields.examDate !== null },
    });
  } catch (err: any) {
    console.error("exam-parse: خطأ غير متوقع:", err?.message);
    await refundAiCreditIfNeeded(supabase, userId, (guard as any)?.refId ?? "");
    return NextResponse.json({ success: false, error: "حصل خطأ غير متوقع — جرب تاني." }, { status: 500 });
  }
}
