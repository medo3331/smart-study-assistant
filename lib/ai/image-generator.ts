/**
 * lib/ai/image-generator.ts — توليد الصور التعليمية
 *
 * سلسلة مزوّدين مع Fallback:
 *   OpenRouter (flux.2-pro) — الأساسي ⭐
 *     → Pollinations (مجاني) → DALL-E 3 (OpenAI)
 *     → Flux Pro (Replicate) → SD3/SDXL (Stability)
 *
 * أي مزوّد مدفوع بيشتغل بمفتاح البيئة الخاص به، ولو المفتاح مش موجود
 * بيتعدّى للذي بعده — ووجود Pollinations المجاني معناه إن الخدمة
 * بتفضل شغالة حتى لو مفيش أي مفاتيح مدفوعة خالص.
 *
 * ملحوظة: دي طبقة المزوّدين المستقلة عن مسار الـ media router في
 * /api/ai (اللي كان محتكر على Gemini) وبتستخدمها خدمة "استوديو الصور
 * التعليمية" + زرار إنشاء الصورة في صفحة الإنشاء.
 */

import {
  aspectRatioForSize,
  generateWithOpenRouterImages,
  OpenRouterCreditsExhaustedError,
  OPENROUTER_SLUG_BY_KEY,
  openRouterCreditsExhausted,
  type OpenRouterImageModelKey,
} from "./openrouter-image";
import { recordShadowUsage, type ShadowMeterContext } from "./shadow-meter";

export type ImageModel =
  | "openrouter-flux"
  | "openrouter-seedream"
  | "pollinations"
  | "dall-e-3"
  | "flux-pro"
  | "stable-diffusion-xl";
export type ImageSize = "1024x1024" | "1024x1792" | "1792x1024";
export type ImageStyle = "educational" | "realistic" | "cartoon" | "infographic";

/**
 * ⭐ **الموديل الافتراضي** — `black-forest-labs/flux.2-pro` عبر OpenRouter.
 *
 * ليه: OpenRouter **هو** المزوّد الأساسي في المشروع (مفتاحه موجود
 * وفعّال)، ومفيش دمج جديد ولا إعداد. و`flux.2-pro` أرخص وأسرع من
 * `seedream-4.5` ⇒ نبدأ بيه، والبديل متاح للمستخدم يختاره.
 */
export const DEFAULT_IMAGE_MODEL: ImageModel = "openrouter-flux";

/** الموديلات اللي بتمشي على OpenRouter. */
const OPENROUTER_KEYS = Object.keys(
  OPENROUTER_SLUG_BY_KEY,
) as OpenRouterImageModelKey[];

/** هل الموديل ده OpenRouter؟ */
export function isOpenRouterImageModel(model: ImageModel): boolean {
  return (OPENROUTER_KEYS as string[]).includes(model);
}

/** الاسم اللي بيتعرض للمستخدم (نفس slug بتاع OpenRouter). */
export function imageModelLabel(model: ImageModel): string {
  if (isOpenRouterImageModel(model)) {
    return OPENROUTER_SLUG_BY_KEY[model as OpenRouterImageModelKey];
  }
  return model;
}

/**
 * المزوّد اللي ولّد الصورة فعلياً — من اسم/موديل النتيجة.
 *
 * ⚠️ **ليه محتاجينها**: `recordAiOperation` بيتسجّل بالمزوّد (مش بالموديل)
 *    ⇒ التقارير لازم تعرف: ده OpenRouter ولا Pollinations ولا غيرهم.
 *
 * ⚠️ `pollinations` برّه `AiProviderName` — بس العمود في القاعدة `text`
 *    و`estimateCost` بقى آمن مع المزوّد المجهول.
 */
export function imageProviderFor(model: string): string {
  if (Object.values(OPENROUTER_SLUG_BY_KEY).includes(model as never)) {
    return "openrouter";
  }
  if (model === "pollinations") return "pollinations";
  if (model === "dall-e-3") return "openai";
  if (model === "flux-pro") return "replicate";
  if (model === "stable-diffusion-xl") return "stability";
  return "openrouter";
}

export interface GenerateImageOptions {
  prompt: string;
  subject?: string;
  stage?: string;
  model?: ImageModel;
  size?: ImageSize;
  style?: ImageStyle;
  language?: "ar" | "en";
  /**
   * 🧾 Shadow metering (Phase A) — اختياري. عند تمريره تُسجَّل كل محاولة
   *   مزوّد (أساسية وfallback) في `ai_usage_events` قياسًا فقط: لا حجز،
   *   لا خصم، لا تعديل رصيد. فشل القياس لا يعطّل التوليد.
   */
  metering?: ShadowMeterContext;
}

export interface ImageResult {
  url: string;
  revisedPrompt?: string;
  model: string;
  /** تكلفة تقريبية بالدولار — للتسجيل والتقارير فقط. */
  cost: number;
}

const REQUEST_TIMEOUT_MS = 90_000;
const FLUX_POLL_TIMEOUT_MS = 120_000;

// ============================================
// 1. بناء Prompt تعليمي محسّن
// ============================================
export function buildEducationalImagePrompt(options: GenerateImageOptions): string {
  const { prompt, subject, stage, style = "educational", language = "ar" } = options;

  const styleInstructions: Record<ImageStyle, string> = {
    educational: `Create a clear, educational illustration suitable for students.
Use bright colors, clean lines, and labeled diagrams.
Include visual metaphors that make abstract concepts concrete.
The image should look like a high-quality textbook illustration.`,

    realistic: `Create a photorealistic image that accurately depicts the scientific concept.
Suitable for advanced students. Include real-world context.`,

    cartoon: `Create a friendly, colorful cartoon illustration perfect for young learners.
Use cute characters, simple shapes, and fun visual metaphors.
Style similar to educational children's books.`,

    infographic: `Create a clean, modern infographic-style illustration.
Use icons, arrows, and structured layout.
Include data visualization elements where appropriate.
Minimal text, maximum visual clarity.`,
  };

  const stageAdjustments: Record<string, string> = {
    "ابتدائي": "Very simple, colorful, child-friendly. Large elements, minimal detail.",
    "متوسط": "Moderate complexity. Include some technical detail with visual explanations.",
    "إعدادي": "Moderate complexity. Include some technical detail with visual explanations.",
    "ثانوي": "Detailed and scientifically accurate. Include labels and annotations.",
    "جامعي": "Professional, publication-quality. Include complex diagrams and data.",
  };

  let fullPrompt = `${prompt}\n\n${styleInstructions[style]}`;

  if (stage && stageAdjustments[stage]) {
    fullPrompt += `\nTarget audience: ${stageAdjustments[stage]}`;
  }

  if (subject) {
    fullPrompt += `\nSubject context: ${subject}`;
  }

  if (language === "ar") {
    fullPrompt += `\nIf any text appears in the image, use Arabic script.`;
  }

  return fullPrompt;
}

// ============================================
// ============================================
// 1.5. OpenRouter Images — المزوّد الأساسي ⭐
//     `POST https://openrouter.ai/api/v1/images`
//     الموديل الافتراضي: black-forest-labs/flux.2-pro
// ============================================

/**
 * يولّد صورة من OpenRouter ويحوّلها لـ data URL.
 *
 * ⚠️ **ليه data URL**: الرد بيرجّع `b64_json` (base64 خام) — والواجهة
 *    محتاجة رابط جاهز للعرض والتحميل. والـ mime type بنحدّده من **بايتات
 *    الصورة نفسها** (مش من content-type — مفيش content-type أصلاً).
 */
async function generateWithOpenRouter(
  prompt: string,
  size: ImageSize,
  model: OpenRouterImageModelKey
): Promise<ImageResult> {
  const result = await generateWithOpenRouterImages({
    prompt,
    model,
    // ⚠️ دُرّة الدقة الثابتة `1K` — المقاس بيتحدد من الـ aspect ratio.
    resolution: "1K",
    aspectRatio: aspectRatioForSize(size),
  });

  return {
    url: `data:${result.mimeType};base64,${result.base64}`,
    model: result.model,
    cost: result.cost,
  };
}
/**
 * lib/ai/image-generator.ts — توليد الصور التعليمية
 *
 * سلسلة مزوّدين مع Fallback:
 *   OpenRouter (flux.2-pro) — الأساسي ⭐
 *     → Pollinations (مجاني) → DALL-E 3 (OpenAI)
 *     → Flux Pro (Replicate) → SD3/SDXL (Stability)
 *
 * أي مزوّد مدفوع بيشتغل بمفتاح البيئة الخاص به، ولو المفتاح مش موجود
 * بيتعدّى للذي بعده — ووجود Pollinations المجاني معناه إن الخدمة
 * بتفضل شغالة حتى لو مفيش أي مفاتيح مدفوعة خالص.
 *
 * ملحوظة: دي طبقة المزوّدين المستقلة عن مسار الـ media router في
 * /api/ai (اللي كان محتكر على Gemini) وبتستخدمها خدمة "استوديو الصور
 * التعليمية" + زرار إنشاء الصورة في صفحة الإنشاء.
 */

// 2. Pollinations — مجاني وسريع، المزوّد الأول والفولباك الدائم
//    (موديل flux عبر Pollinations بيكتب نصوص عربي/إنجليزي كويس
//     و &nologo=true بيشيل اللوجو عشان الصور تبقى جاهزة للملفات)
// ============================================

/**
 * ⏱️ مهلة قصيرة نسبيًا: لو سيرفر Pollinations اتأخر أكتر من كده بنلغي
 * الطلب فورًا (AbortController) وننقل للمزوّد اللي بعده في السلسلة
 * بدل ما المستخدم يقعد مستني.
 */
const POLLINATIONS_TIMEOUT_MS = 20_000;

async function generateWithPollinations(
  prompt: string,
  size: ImageSize
): Promise<ImageResult> {
  const apiKey = process.env.POLLINATIONS_API_KEY;
  const seed = Math.floor(Math.random() * 1_000_000);
  const [width, height] = size.split("x").map(Number);

  const encodedPrompt = encodeURIComponent(prompt);
  const url = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${width}&height=${height}&model=flux&nologo=true&seed=${seed}`;

  const headers: Record<string, string> = {};
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), POLLINATIONS_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      throw new Error(
        `Pollinations timed out after ${POLLINATIONS_TIMEOUT_MS / 1000}s — falling back`
      );
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw new Error(`Pollinations failed: ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  if (!arrayBuffer.byteLength) {
    throw new Error("Pollinations returned an empty image");
  }

  const contentType = response.headers.get("content-type") ?? "image/jpeg";
  const mimeType = contentType.startsWith("image/")
    ? contentType.split(";")[0]
    : "image/jpeg";
  const base64Image = `data:${mimeType};base64,${Buffer.from(arrayBuffer).toString("base64")}`;

  return {
    url: base64Image,
    model: "pollinations",
    cost: 0, // مجاني — لا تكلفة
  };
}

// ============================================
// 3. DALL-E 3 (OpenAI) — الأعلى جودة
// ============================================
async function generateWithDalle3(prompt: string, size: ImageSize): Promise<ImageResult> {
  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "dall-e-3",
      prompt,
      n: 1,
      size,
      quality: "standard",
      style: "vivid",
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const err = await response.text().catch(() => "");
    throw new Error(`DALL-E 3 failed: ${response.status} — ${err.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    data?: Array<{ url?: string; revised_prompt?: string }>;
  };
  const first = data.data?.[0];
  if (!first?.url) throw new Error("DALL-E 3 returned no image");

  return {
    url: first.url,
    revisedPrompt: first.revised_prompt,
    model: "dall-e-3",
    cost: size === "1024x1024" ? 0.04 : 0.08,
  };
}

// ============================================
// 4. Flux Pro (Replicate) — سريع وممتاز
// ============================================
async function generateWithFlux(prompt: string, size: ImageSize): Promise<ImageResult> {
  const token = process.env.REPLICATE_API_TOKEN;
  const [width, height] = size.split("x").map(Number);

  const response = await fetch(
    "https://api.replicate.com/v1/models/black-forest-labs/flux-1.1-pro/predictions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        input: {
          prompt,
          aspect_ratio:
            size === "1024x1024" ? "1:1" : size === "1024x1792" ? "9:16" : "16:9",
          output_format: "png",
          width,
          height,
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    throw new Error(`Flux failed: ${response.status}`);
  }

  type Prediction = {
    status: string;
    output?: string[] | string;
    error?: unknown;
    urls?: { get?: string };
  };

  let result = (await response.json()) as Prediction;
  const started = Date.now();

  // Poll for completion
  while (result.status !== "succeeded" && result.status !== "failed") {
    if (Date.now() - started > FLUX_POLL_TIMEOUT_MS) {
      throw new Error("Flux generation timed out");
    }
    if (!result.urls?.get) throw new Error("Flux returned no polling URL");
    await new Promise((r) => setTimeout(r, 2000));
    const poll = await fetch(result.urls.get, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    result = (await poll.json()) as Prediction;
  }

  if (result.status === "failed") {
    throw new Error(`Flux generation failed: ${String(result.error ?? "unknown")}`);
  }

  const output = Array.isArray(result.output) ? result.output[0] : result.output;
  if (!output) throw new Error("Flux returned no output");

  return {
    url: output,
    model: "flux-pro",
    cost: 0.055,
  };
}

// ============================================
// 5. Stable Diffusion (Stability AI) — الأرخص بين المدفوعين
// ============================================
async function generateWithSDXL(prompt: string, size: ImageSize): Promise<ImageResult> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append(
    "aspect_ratio",
    size === "1024x1024" ? "1:1" : size === "1024x1792" ? "9:16" : "16:9"
  );
  form.append("output_format", "png");

  const response = await fetch(
    "https://api.stability.ai/v2beta/stable-image/generate/sd3",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.STABILITY_API_KEY}`,
        Accept: "application/json",
      },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    throw new Error(`Stability failed: ${response.status}`);
  }

  const data = (await response.json()) as { image?: string };
  if (!data.image) throw new Error("Stability returned no image data");

  return {
    url: `data:image/png;base64,${data.image}`,
    model: "stable-diffusion-xl",
    cost: 0.035,
  };
}

// ============================================
// 6. الدالة الرئيسية مع Fallback
// ============================================
export async function generateEducationalImage(
  options: GenerateImageOptions
): Promise<ImageResult> {
  // ⚠️ **الافتراضي بقى OpenRouter** (flux.2-pro) — مش Pollinations.
  const { model = DEFAULT_IMAGE_MODEL, size = "1024x1024", metering } = options;

  const enhancedPrompt = buildEducationalImagePrompt(options);

  // Fallback chain: ابدأ بالموديل المطلوب ثم جرّب الباقي بالترتيب.
  // المفتاح = متطلب البيئة؛ `undefined` يعني المزوّد شغال من غير مفتاح (مجاني).
  const generators: Array<{
    name: ImageModel;
    fn: () => Promise<ImageResult>;
    key?: string;
  }> = [
    {
      // ⭐ OpenRouter — المزوّد الأساسي في المشروع.
      name: "openrouter-flux",
      fn: () =>
        generateWithOpenRouter(enhancedPrompt, size, "openrouter-flux"),
      key: "OPENROUTER_API_KEY",
    },
    {
      name: "openrouter-seedream",
      fn: () =>
        generateWithOpenRouter(enhancedPrompt, size, "openrouter-seedream"),
      key: "OPENROUTER_API_KEY",
    },
    {
      name: "pollinations",
      fn: () => generateWithPollinations(enhancedPrompt, size),
      // مجاني — من غير مفتاح
    },
    {
      name: "dall-e-3",
      fn: () => generateWithDalle3(enhancedPrompt, size),
      key: "OPENAI_API_KEY",
    },
    {
      name: "flux-pro",
      fn: () => generateWithFlux(enhancedPrompt, size),
      key: "REPLICATE_API_TOKEN",
    },
    {
      name: "stable-diffusion-xl",
      fn: () => generateWithSDXL(enhancedPrompt, size),
      key: "STABILITY_API_KEY",
    },
  ];

  const startIndex = generators.findIndex((g) => g.name === model);
  const first = startIndex >= 0 ? startIndex : 0;
  const ordered = [generators[first], ...generators.filter((_, i) => i !== first)];

  for (const gen of ordered) {
    if (gen.key && !process.env[gen.key]) {
      console.warn(`[Image Gen] Skipping ${gen.name}: no API key`);
      continue;
    }

    // ⚠️ **رصيد OpenRouter خلص** ⇒ متنسألوش تاني (الموديل التاني
    //   |OpenRouter كمان). الـ كاش في openrouter-image بيمنع نداء
    //    الشبكة، بس السطر ده بيوفّر لوجينته الكرم.
    if (isOpenRouterImageModel(gen.name) && openRouterCreditsExhausted()) {
      console.warn(`[Image Gen] Skipping ${gen.name}: رصيد OpenRouter خلص`);
      continue;
    }

    try {
      const attemptStartedAt = Date.now();
      const result = await gen.fn();
      console.log(`[Image Gen] Success with ${gen.name} (~$${result.cost})`);
      // 🧾 Shadow metering: محاولة ناجحة — صورة واحدة، الموديل = اسم
      //   المولّد (مطابق لمفاتيح سجل الأسعار). قياس فقط — لا محاسبة.
      //   Phase A.1: تكلفة المزوّد الفعلية (usage.cost من OpenRouter)
      //   تُحفظ منفصلة عن تقدير السجل — لا يُخلط actual بـestimated.
      if (metering) {
        void recordShadowUsage({
          ctx: metering,
          feature: "image_gen",
          unit: "images",
          units: 1,
          attemptNo: ordered.indexOf(gen),
          provider: imageProviderFor(gen.name),
          model: gen.name,
          status: "completed",
          latencyMs: Date.now() - attemptStartedAt,
          extraMetadata: {
            size,
            requested_model: model,
            ...(Number.isFinite(result.cost) && result.cost > 0
              ? { cost_usd_actual: result.cost }
              : {}),
          },
        });
      }
      return result;
    } catch (err) {
      // 🧾 Shadow metering: محاولة فاشلة — fallback الفعلي بيتقاس من الكود.
      if (metering) {
        void recordShadowUsage({
          ctx: metering,
          feature: "image_gen",
          unit: "images",
          units: 0,
          attemptNo: ordered.indexOf(gen),
          provider: imageProviderFor(gen.name),
          model: gen.name,
          status: "error",
          extraMetadata: { size, requested_model: model },
        });
      }
      // ⚠️ **رصيد OpenRouter خلص** (402) — مش فشل تقني. بنسجّله ونكمّل
      //    للسلسلة (Pollinations المجاني). الـ openrouter-image module
      //    كاش الرصيد نفسه ⇒ الطلب الجاي مش هيحاول تاني لحد ١٠ دقايق.
      if (err instanceof OpenRouterCreditsExhaustedError) {
        console.warn(
          "[Image Gen] OpenRouter رصيده خلص — بنكمل للمزوّد المجاني",
        );
      } else {
        console.error(`[Image Gen] ${gen.name} failed:`, (err as Error).message);
      }
    }
  }

  throw new Error("عذراً، تعذر توليد الصورة حالياً. يرجى المحاولة مرة أخرى لاحقاً.");
}
