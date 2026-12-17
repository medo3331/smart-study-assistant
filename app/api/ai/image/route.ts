/**
 * /api/ai/image — توليد الصور التعليمية (خدمة الاستوديو)
 *
 * المزوّدون المدفوعون مع Fallback: DALL-E 3 → Flux Pro → SDXL.
 * الباقة بتحدد الموديلات المتاحة (الجدول في service-registry).
 */
import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { imageStudioCreditCost } from "@/lib/ai/credit-pricing";
import {
  generateEducationalImage,
  imageModelLabel,
  imageProviderFor,
  type ImageModel,
  type ImageSize,
  type ImageStyle,
} from "@/lib/ai/image-generator";
import { consumeServiceQuota, IMAGE_MODELS_BY_TIER, resolveServiceTier } from "@/lib/ai/service-registry";

const MAX_PROMPT_CHARS = 1000;
// ⏱ توليد الصور بياخد 10-30 ثانية (DALL-E/Flux) — من غير المهلة Vercel
//    بيقتل الطلب عند الافتراضي ⇒ 502.
export const maxDuration = 60;
const VALID_SIZES: ImageSize[] = ["1024x1024", "1024x1792", "1792x1024"];
const VALID_STYLES: ImageStyle[] = ["educational", "realistic", "cartoon", "infographic"];
/**
 * ⚠️ **`openrouter-flux` هو الافتراضي** (black-forest-labs/flux.2-pro) —
 *    OpenRouter هو المزوّد الأساسي في المشروع ومفتاحه موجود.
 *    و`openrouter-seedream` (bytedance-seed/seedream-4.5) البديل.
 */
const VALID_MODELS: ImageModel[] = [
  "openrouter-flux",
  "openrouter-seedream",
  "pollinations",
  "dall-e-3",
  "flux-pro",
  "stable-diffusion-xl",
];

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    // ── صلاحية باقة مدفوعة (خادم-side): الأساسية 2/يوم · Pro 5 · Ultra 15 ──
    const tier = await resolveServiceTier(supabase, user.id);
    if (tier === "free") {
      return NextResponse.json(
        {
          error: {
            code: "PREMIUM_REQUIRED",
            message: "توليد الصور متاح لمشتركي الباقات المدفوعة — الأساسية (2/يوم) أو Pro (5/يوم) أو Ultra (15/يوم). اشترك من صفحة الباقات.",
          },
        },
        { status: 403 }
      );
    }

    // حماية من الضغط المتواصل (مهم خصوصًا إن المزوّد المجاني مفتوح للكل)
    const limited = await checkRateLimit(`image:${user.id}`, 3, 60_000, "message");
    if (limited) return limited;

    // الباقة بتحدد هل الخدمة متاحة أصلًا + الحد اليومي
    const quota = await consumeServiceQuota(supabase, user.id, "image");
    if (!quota.allowed) {
      return NextResponse.json(
        { error: { message: quota.reasonAr, code: "QUOTA_EXCEEDED", tier: quota.tier, resetAtUtc: quota.resetAtUtc } },
        { status: 402 }
      );
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const prompt = String(body?.prompt ?? "").trim().slice(0, MAX_PROMPT_CHARS);
    if (prompt.length < 3) {
      return NextResponse.json(
        { error: { message: "اكتب وصفًا واضحًا للصورة (٣ أحرف على الأقل)." } },
        { status: 400 }
      );
    }

    const size = VALID_SIZES.includes(body?.size as ImageSize)
      ? (body?.size as ImageSize)
      : "1024x1024";
    const style = VALID_STYLES.includes(body?.style as ImageStyle)
      ? (body?.style as ImageStyle)
      : "educational";

    // موديل الصور حسب الباقة — لو المطلوب مش متاح نزل لأفضل مسموح
    const allowedModels = IMAGE_MODELS_BY_TIER[quota.tier];
    const requested = VALID_MODELS.includes(body?.model as ImageModel)
      ? (body?.model as ImageModel)
      : undefined;
    const model: ImageModel =
      requested && allowedModels.includes(requested)
        ? requested
        : allowedModels[0];

    // 💳 محاسبة مركزية: حجز Credits ذري قبل أي مزود — السعر حسب الموديل
    // (imageStudioCreditCost). الحصة اليومية (consume_service_quota) تعدّ
    // العملية، والـLedger يحاسب التكلفة — نظامان مستقلان بلا ازدواج.
    // المزود لا يُستدعى إطلاقًا عند فشل الحجز، والفشل يسترجع الحجز.
    const guard = await guardAiAccessAndReserve(supabase, user.id, model, {
      isAnonymous: Boolean(user.is_anonymous),
      cost: imageStudioCreditCost(model),
      refId: `studio:${user.id}:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    if (!guard.ok) return guard.response;

    const result = await generateEducationalImage({
      prompt,
      subject: typeof body?.subject === "string" ? body.subject.slice(0, 120) : undefined,
      stage: typeof body?.stage === "string" ? body.stage.slice(0, 40) : undefined,
      model,
      size,
      style,
      language: "ar",
      // 🧾 Shadow metering (Phase A.3): هوية الطلب المنطقي = مفتاح الحجز
      //   نفسه (guard.refId) — كل محاولة في السلسلة (flux→seedream→
      //   pollinations→dall-e→flux-pro→sdxl) تُسجَّل داخل generateEducationalImage
      //   بـattemptNo متزايد، والنجاح يحمل cost_usd_actual من المزوّد.
      //   ⚠️ operationId: null — العمود uuid في قاعدة البيانات وrefId نصي
      //   (نفس نمط TTS/STT: المفتاح النصي في idempotencyKey فقط).
      //   قياس فقط: لا خصم إضافي ولا refund هنا — المحاسبة في guard أعلاه.
      metering: { userId: user.id, operationId: null, idempotencyKey: guard.refId },
    }).catch(async (err) => {
      // فشل المزود ⇒ استرجاع الحجز (سياسة الحصة اليومية: الخانة لا تُرجع —
      // موثقة في service-registry.refundServiceQuota)
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      throw err;
    });

    return NextResponse.json({
      url: result.url,
      revisedPrompt: result.revisedPrompt,
      model: result.model,
      // ⚠️ الاسم المألوف للـ UI (slug OpenRouter كامل).
      modelLabel: imageModelLabel(model),
      // ⚠️ المزوّد الفعلي — OpenRouter ولا Pollinations (المجاني).
      provider: imageProviderFor(result.model),
      cost: result.cost,
      quota: { remaining: quota.remaining, limit: quota.limit },
    });
  } catch (err) {
    console.error("[Image API]", err);
    return NextResponse.json(
      { error: { message: (err as Error).message || "تعذّر توليد الصورة." } },
      { status: 500 }
    );
  }
}
