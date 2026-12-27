import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { recordDirectProviderAttempt, startProviderAttempt } from "@/lib/ai/direct-provider-usage";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from "next/server";
import Groq from "groq-sdk";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { resolveActor } from "@/lib/policy";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { GROQ_MODELS } from "@/lib/ai-config";
import { checkSubscriptionQuota, refundSubscriptionQuota } from "@/lib/ai/quota-check";

/** أقصى طول لأي حقل نصي جاي من الكلاينت. */
const MAX_FIELD_CHARS = 200;
/** حدود عدد الأيام المسموح بها. */
const MIN_DAYS = 1;
const MAX_DAYS = 60;

function errorDetails(error: unknown) {
  if (typeof error !== "object" || error === null) return { message: "", status: undefined };
  const candidate = error as { message?: unknown; status?: unknown };
  return {
    message: typeof candidate.message === "string" ? candidate.message : "",
    status: typeof candidate.status === "number" ? candidate.status : undefined,
  };
}

export async function POST(req: Request) {
  let guard: any = null;
  let __hUser: any = null;
  let __hSupabase: any = null;
  try {
    // ١) لازم مستخدم مسجّل — الراوت ده كان مفتوح وبيستهلك توكنز لأي حد
    const { user, supabase, response: authError } = await requireUser("success");
    __hUser = user; __hSupabase = supabase;
    if (authError) return authError;

    // ٢) حدّ استخدام: توليد الخطة أغلى طلب عندنا
    const limited = await checkRateLimit(`plan:${user.id}`, 8, 60_000, "success");
    if (limited) return limited;

    // الكوتة المركزية + المفتاح الذكي الفريد (idempotency + fail-open/fail-closed)
    const actor = await resolveActor(supabase, user.id, user.email ?? null);
    const quota = await checkSubscriptionQuota(user.id, "message", actor.isOwner);
    if (!quota.allowed) {
      return NextResponse.json(
        { success: false, error: quota.reasonAr ?? "تم تجاوز حد الخدمة.", retryable: false },
        { status: 429 }
      );
    }

    // Phase H: credit gate — التكلفة من CREDIT_COSTS، مع استثناء المستخدم الجديد (0 خطط) عند نقص الرصيد.
    guard = await guardAiAccessAndReserve(supabase, user.id, "openai/gpt-oss-120b", {
      cost: getCreditCost("generate-plan"),
    });
    if (!guard.ok) {
      const isInsufficient = guard.response?.status === 402;
      if (isInsufficient) {
        const { count: existingPlans } = await supabase
          .from("study_plans")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id);
        if ((existingPlans ?? 0) === 0) {
          guard = { ok: true, reserved: false, reserveRef: null };
        } else {
          return guard.response;
        }
      } else {
        return guard.response;
      }
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "البيانات المبعوتة غير صالحة." },
        { status: 400 }
      );
    }

    const subject = clampText(body.subject, MAX_FIELD_CHARS).trim();
    const stage = clampText(body.stage, MAX_FIELD_CHARS).trim();
    const level = clampText(body.level, MAX_FIELD_CHARS).trim();
    const daysCount = Number(body.daysCount);

    if (!subject || !stage || !level) {
      return NextResponse.json(
        { success: false, error: "جميع الحقول مطلوبة لتوليد الخطة الدراسية." },
        { status: 400 }
      );
    }

    if (!Number.isInteger(daysCount) || daysCount < MIN_DAYS || daysCount > MAX_DAYS) {
      return NextResponse.json(
        {
          success: false,
          error: `عدد الأيام لازم يكون رقم صحيح بين ${MIN_DAYS} و ${MAX_DAYS}.`,
        },
        { status: 400 }
      );
    }

    // تجميع وقراءة المفاتيح من متغيرات البيئة
    const rawKeys = [
      process.env.GROQ_API_KEY_1,
      process.env.GROQ_API_KEY_2,
      process.env.GROQ_API_KEY_3,
      process.env.GROQ_API_KEY,
    ];

    // إزالة المسافات الزائدة والتأكد من صحة النص
    const validKeys = rawKeys
      .map((k) => k?.trim())
      .filter((k): k is string => typeof k === "string" && k.length > 0);

    const apiKeys = Array.from(new Set(validKeys));

    if (apiKeys.length === 0) {
      console.error("generate-plan: مفيش أي GROQ_API_KEY معرف");
      await refundAiCreditIfNeeded(__hSupabase, (__hUser?.id ?? ""), (guard as any)?.refId ?? "");
      return NextResponse.json(
        { success: false, error: "الخدمة غير متاحة حالياً." },
        { status: 503 }
      );
    }

    // تعليمات خفيفة وموزونة جداً لمنع استهلاك التوكنز وتجاوز TPM
    const messages: Groq.Chat.Completions.ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: `أنت معلم خبير. أنشئ هيكل خطة دراسية خفيف جداً بدون شروحات مطولة أو كويزات. أخرج JSON فقط بدون Markdown.
إذا كان اسم المادة غير صحيح أو غير مفهوم:
{"isValid": false, "reason": "اسم المادة غير واضح."}

إذا كان صحيحاً، أرجع الخطة بالهيكل التالي:
{
  "isValid": true,
  "days": [
    {
      "day": 1,
      "title": "عنوان الدرس الرئيسي",
      "description": "ملخص مكثف من سطر واحد فقط عن الدرس."
    }
  ]
}`,
      },
      {
        role: "user",
        content: `أنشئ خطة دراسية لمادة "${subject}"، المرحلة: "${stage}"، المستوى: "${level}"، المدة: ${daysCount} يوم.`,
      },
    ];

    let rawContent = "";
    let lastError: unknown = null;

    // التنقل بين المفاتيح وتجاهل أي مفتاح به خطأ أو منتهي
    // Phase 5-C4 (shadow): one event per ACTUAL provider request in this loop.
    const usage = resolveUsageRequestContext(req, __hUser?.id ?? null, { feature: "study_plan" });
    let attemptNo = 0;
    for (const apiKey of apiKeys) {
      try {
      const doneMs = startProviderAttempt();
        const groq = new Groq({ apiKey });
        const completion = await groq.chat.completions.create({
          model: GROQ_MODELS.fast,
          messages,
          temperature: 0.3,
          max_tokens: 1500,
          response_format: { type: "json_object" },
        });

        rawContent = completion.choices[0]?.message?.content || "";
        await recordDirectProviderAttempt({ usage, feature: "study_plan", attemptNo: attemptNo++, provider: "groq", model: GROQ_MODELS.fast, status: rawContent ? "completed" : "failed_after_response", promptTokens: completion.usage?.prompt_tokens, completionTokens: completion.usage?.completion_tokens, latencyMs: doneMs() });
        if (rawContent) break; // عند نجاح أي مفتاح نخرج فوراً
        await recordDirectProviderAttempt({ usage, feature: "study_plan", attemptNo: attemptNo++, provider: "groq", model: GROQ_MODELS.fast, status: "failed_no_response", latencyMs: doneMs() });
      } catch (err) {
        console.warn(`فشل المفتاح الحالي (${errorDetails(err).message})، جاري تجربة المفتاح التالي...`);
        lastError = err;
      }
    }

    if (!rawContent) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      await refundSubscriptionQuota(user.id, "message", quota?.idempotencyKey);
      throw lastError || new Error("فشلت جميع المفاتيح المتاحة في الاتصال بالخدمة.");
    }

    // ٣) الموديل ممكن يرجّع JSON مكسور — ده خطأ متوقّع مش كراش
    let parsedData: unknown;
    try {
      parsedData = JSON.parse(rawContent);
    } catch {
      console.error("generate-plan: رد غير صالح من الموديل");
      return NextResponse.json(
        { success: false, error: "الرد جه بشكل غير مفهوم. حاول تاني." },
        { status: 502 }
      );
    }

    const parsedPlan =
      typeof parsedData === "object" && parsedData !== null
        ? (parsedData as { isValid?: unknown; reason?: unknown; days?: unknown })
        : null;

    if (parsedPlan?.isValid === false) {
      return NextResponse.json({
        success: false,
        error:
          typeof parsedPlan.reason === "string"
            ? parsedPlan.reason
            : "اسم المادة غير واضح، يرجى كتابة اسم مادة صريحة.",
      });
    }

    // ٤) نتأكد إن الشكل اللي رجع فعلاً فيه أيام قبل ما نرجّعه للكلاينت
    if (!Array.isArray(parsedPlan?.days) || parsedPlan.days.length === 0) {
      console.error("generate-plan: رد بدون أيام");
      return NextResponse.json(
        { success: false, error: "مقدرتش أبني الخطة. حاول تاني بعد شوية." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      data: parsedData,
    });

  } catch (error) {
    try { if (guard && (guard as any)?.refId) await refundAiCreditIfNeeded(__hSupabase, (__hUser?.id ?? ''), (guard as any).refId); } catch {}
    console.error("Groq API Error:", error);

    // ٥) رسايل عامة للكلاينت — تفاصيل الخطأ بتفضل في اللوج بس
    const { message, status } = errorDetails(error);
    const isRateLimit = message.includes("TPM") || status === 413 || status === 429;
    const errorMsg = isRateLimit
      ? "الخدمة مشغولة دلوقتي. حاول تاني بعد دقيقة."
      : "حصل خطأ أثناء توليد الخطة. حاول تاني.";

    return NextResponse.json(
      { success: false, error: errorMsg },
      { status: isRateLimit ? 429 : 500 }
    );
  }
}
