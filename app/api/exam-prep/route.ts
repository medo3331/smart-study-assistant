/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import Groq from "groq-sdk";

import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { recordDirectProviderAttempt, startProviderAttempt } from "@/lib/ai/direct-provider-usage";
import { GROQ_MODELS } from "@/lib/ai-config";
import { planShape, type DayKind } from "@/lib/exam-intent";
import {
  fallbackPrepDescription,
  fallbackPrepTitle,
  fetchProposedPrep,
  normalizeExamPrepInput,
  savePrepProposal,
  type PrepDraftDay,
} from "@/lib/exam-prep";

/* ==========================================================================
   POST /api/exam-prep — بدء رحلة استعداد (Phase 1)
   --------------------------------------------------------------------------
   نفس هندسة /api/exam-plan المجرَّبة: **شكل الأيام يتحدد في الكود**
   (`planShape`) والموديل يملأ العناوين فقط. الفرق الجوهري: الناتج يُحفظ
   بحالة `proposed` — **مقترح لا يُفعَّل إلا باعتماد الطالب** (Guided
   Planning، قرار معتمد) عبر POST /api/exam-prep/[id]/approve.

   الكريدت: نفس تكلفة توليد خطة الطوارئ (cost 3) — حجز قبل النداء واسترجاع
   عند فشل المزوّد. عرض/اعتماد خطة محفوظة لا يستهلك أي كريدت (بلا نداء AI).
   ========================================================================== */

export async function POST(req: Request) {
  let guard: any = null;
  let userId = "";
  let supabase: any = null;
  try {
    const { user, supabase: sb, response: authError } = await requireUser("success");
    supabase = sb;
    if (authError) return authError;
    userId = user?.id ?? "";

    const limited = await checkRateLimit(`exam-prep:${userId}`, 6, 60_000, "success");
    if (limited) return limited;

    guard = await guardAiAccessAndReserve(supabase, userId, "openai/gpt-oss-120b", { cost: 3 });
    if (!guard.ok) return guard.response;

    const body = await req.json().catch(() => null);
    const input = normalizeExamPrepInput(body);
    if (!input.ok) {
      return NextResponse.json({ success: false, error: input.error }, { status: 400 });
    }
    const { subject, topics } = input.value;
    const daysCount = input.daysCount;

    const shape = planShape(daysCount);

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
      console.error("exam-prep: مفيش أي GROQ_API_KEY معرف");
      await refundAiCreditIfNeeded(supabase, userId, (guard as any)?.refId ?? "");
      return NextResponse.json({ success: false, error: "الخدمة غير متاحة حالياً." }, { status: 503 });
    }

    const roleLines = shape
      .map((kind: DayKind, i: number) => {
        const n = i + 1;
        if (kind === "quiz") {
          return `اليوم ${n}: اختبار شامل — عنوانه يوضّح إنه مراجعة نهائية واختبار على كل المنهج. مفيش محتوى جديد.`;
        }
        if (kind === "review") {
          return `اليوم ${n}: مراجعة — تثبيت اللي اتعلمه في الأيام اللي فاتت. مفيش محتوى جديد.`;
        }
        return `اليوم ${n}: محتوى جديد — جزء من المنهج.`;
      })
      .join("\n");

    const messages: Groq.Chat.Completions.ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: `أنت معلم خبير بيساعد طالب بيستعد لامتحان محدد المادة والموعد والدرجة المستهدفة. مهمتك تقسيم المنهج على الأيام المتاحة.

قواعد لازم تتبعها بالحرف:
- أخرج JSON فقط بدون Markdown وبدون أي كلام قبله أو بعده.
- عدد الأيام في الرد لازم يساوي العدد المطلوب بالظبط.
- الأدوار (محتوى / مراجعة / اختبار) محددة سلفاً ومينفعش تغيّرها.
- العنوان قصير جداً (٢ إلى ٥ كلمات) زي "الفصل الأول: المتغيرات".
- الوصف سطر واحد مكثف يقول المطلوب في اليوم ده بالظبط.
- خلي الوصف يخدم هدف وصول الطالب للدرجة المستهدفة.
- اكتب بالعربي المصري البسيط، والمصطلحات التقنية سيبها بالإنجليزي.

الشكل:
{
  "isValid": true,
  "days": [
    { "day": 1, "title": "عنوان قصير", "description": "سطر واحد عن المطلوب." }
  ]
}

لو اسم المادة غير مفهوم أو مش مادة دراسية:
{ "isValid": false, "reason": "سبب قصير بالعربي." }`,
      },
      {
        role: "user",
        content: `المادة: "${subject}"
عدد الأيام المتاحة قبل الامتحان: ${daysCount}
الدرجة المستهدفة: "${input.value.targetGrade}"
${topics ? `المواضيع اللي لازم تتغطّى (من الطالب): ${topics}` : "الطالب ما حددش المواضيع — قسّم المنهج الأساسي للمادة دي بشكل منطقي."}

أدوار الأيام (التزم بها):
${roleLines}

رجّع ${daysCount} يوم بالظبط.`,
      },
    ];

    let rawContent = "";
    let lastError: unknown = null;

    // 🧳 C4 (shadow): الهوية بتتكتب مرة واحدة لكل الطلب المنطقي.
    const usage = resolveUsageRequestContext(req, userId, { feature: "exam_prep" });
    let attemptNo = 0;

    for (const apiKey of apiKeys) {
      const doneMs = startProviderAttempt();
      try {
        const groq = new Groq({ apiKey });
        const completion = await groq.chat.completions.create({
          model: GROQ_MODELS.fast,
          messages,
          temperature: 0.3,
          max_tokens: 1800,
          response_format: { type: "json_object" },
        });
        rawContent = completion.choices[0]?.message?.content || "";
        await recordDirectProviderAttempt({
          usage, feature: "exam_prep", attemptNo: attemptNo++, provider: "groq",
          model: GROQ_MODELS.fast,
          status: rawContent ? "completed" : "failed_after_response",
          promptTokens: completion.usage?.prompt_tokens,
          completionTokens: completion.usage?.completion_tokens,
          latencyMs: doneMs(),
        });
        if (rawContent) break;
      } catch (err) {
        await recordDirectProviderAttempt({
          usage, feature: "exam_prep", attemptNo: attemptNo++, provider: "groq",
          model: GROQ_MODELS.fast, status: "failed_no_response", latencyMs: doneMs(),
        });
        console.warn("exam-prep: فشل مفتاح، بنجرّب اللي بعده");
        lastError = err;
      }
    }

    if (!rawContent) {
      await refundAiCreditIfNeeded(supabase, userId, guard.refId);
      throw lastError || new Error("فشلت جميع المفاتيح المتاحة.");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
    } catch {
      console.error("exam-prep: رد غير صالح من الموديل");
      await refundAiCreditIfNeeded(supabase, userId, guard.refId);
      return NextResponse.json(
        { success: false, error: "الرد جه بشكل غير مفهوم. حاول تاني." },
        { status: 502 }
      );
    }

    const obj = (parsed ?? {}) as { isValid?: unknown; reason?: unknown; days?: unknown };
    if (obj.isValid === false) {
      // المادة غير مفهومة — خطأ الطالب لا عطل مزوّد: لا كريدت أُستهلك فعلياً
      // في توليد مفيد، فبنرجّعه (نفس قرار exam-plan مع الحجز المسبق).
      await refundAiCreditIfNeeded(supabase, userId, guard.refId);
      return NextResponse.json({
        success: false,
        error: typeof obj.reason === "string" && obj.reason ? obj.reason : "اسم المادة غير واضح.",
      });
    }
    if (!Array.isArray(obj.days) || obj.days.length === 0) {
      console.error("exam-prep: رد بدون أيام");
      await refundAiCreditIfNeeded(supabase, userId, guard.refId);
      return NextResponse.json(
        { success: false, error: "مقدرتش أبني الخطة. حاول تاني بعد شوية." },
        { status: 502 }
      );
    }

    // التطبيع: الشكل المحسوب هو الحاكم — عنوان الموديل لو موجود وإلا fallback.
    const modelDays = obj.days as Array<{ day?: unknown; title?: unknown; description?: unknown }>;
    const days: PrepDraftDay[] = shape.map((kind, i) => {
      const n = i + 1;
      const match = modelDays.find((d) => Number(d?.day) === n) ?? modelDays[i] ?? {};
      const rawTitle = typeof match.title === "string" ? match.title.trim() : "";
      const rawDesc = typeof match.description === "string" ? match.description.trim() : "";
      return {
        dayNumber: n,
        kind,
        title: clampText(rawTitle || fallbackPrepTitle(kind, n), 120),
        description: clampText(rawDesc || fallbackPrepDescription(kind, subject), 300),
      };
    });

    const saved = await savePrepProposal(supabase, userId, input.value, days);
    if (!saved.data) {
      console.error("exam-prep: فشل الحفظ", saved.error);
      return NextResponse.json(
        { success: false, error: "اتولّدت الخطة ومقدرتش أحفظها. حاول تاني." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        plan: saved.data,
        needs_approval: true,
      },
    });
  } catch (error: unknown) {
    console.error("exam-prep route error:", error);
    const e = (error ?? {}) as { message?: string; status?: number };
    const isRateLimit = e.message?.includes("TPM") || e.status === 413 || e.status === 429;
    return NextResponse.json(
      {
        success: false,
        error: isRateLimit
          ? "الخدمة مشغولة دلوقتي. حاول تاني بعد دقيقة."
          : "حصل خطأ أثناء بناء الخطة. حاول تاني.",
      },
      { status: isRateLimit ? 429 : 500 }
    );
  }
}

/* ==========================================================================
   GET /api/exam-prep — استئناف رحلة معلّقة (مقترح لم يُعتمد بعد).
   بلا AI وبلا كريدت — قراءة فقط.
   ========================================================================== */
export async function GET() {
  try {
    const { user, supabase, response: authError } = await requireUser("success");
    if (authError) return authError;

    const result = await fetchProposedPrep(supabase, user.id);
    if (result.error) {
      return NextResponse.json({ success: false, error: result.error }, { status: 500 });
    }
    return NextResponse.json({ success: true, data: { plan: result.data } });
  } catch (error) {
    console.error("exam-prep GET error:", error);
    return NextResponse.json({ success: false, error: "خطأ غير متوقع." }, { status: 500 });
  }
}
