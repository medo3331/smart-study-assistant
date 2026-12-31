/**
 * /api/lesson/whiteboard/ai-image — توليد صورة توضيحية AI للسبورة.
 *
 * الطالب بيطلب صورة توضيحية لمفهوم معين جوه السبورة (مثلاً: "وضح لي دورة الدم"
 * ⇒ نولّد دياگرام تعليمي). الراوت:
 *   1. بيبني برومبت إنجليزي نظيف (من lib/lesson/whiteboard/ai-image.ts)
 *   2. بيستدعي generateEducationalImage (نفس سلسلة المزودين: OpenRouter →
 *      Pollinations → DALL-E → Flux → SDXL)
 *   3. بيرفع النتيجة على Supabase Storage في
 *      whiteboard/ai-images/{userId}/{uuid}.png
 *   4. بيرجّع رابط موقَّع (signedUrl) + المسار + البرومبت
 *
 * المحاسبة: حجز كريدت عبر guardAiAccessAndReserve بتكلفة توليد صورة
 * (image-gen-premium = 5 كريدت — نفس تسعير استوديو الصور للموديل الافتراضي
 * OpenRouter flux). الفشل ⇒ استرجاع تلقائي.
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { recordAiUsageTelemetry, scheduleTelemetryRecording } from "@/lib/ai/usage-telemetry";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { generateEducationalImage, imageProviderFor } from "@/lib/ai/image-generator";
import { OPENROUTER_IMAGE_MODELS } from "@/lib/ai/openrouter-image";
import { ensureFileBucket, uploadObject, readFileUrl } from "@/lib/files/storage";
import { dataUrlToBlob } from "@/lib/notes/blob";
import { buildWhiteboardImagePrompt } from "@/lib/lesson/whiteboard/ai-image";

export const maxDuration = 120;

const MAX_TOPIC_CHARS = 200;
const MAX_CHAPTER_CHARS = 120;
const MAX_SUBJECT_CHARS = 120;

/**
 * يحوّل نتيجة generateEducationalImage (data URL أو remote URL) إلى Blob
 * عشان نرفعها على Supabase Storage.
 */
async function imageResultToBlob(url: string): Promise<Blob> {
  if (url.startsWith("data:")) {
    const blob = dataUrlToBlob(url);
    if (!blob) throw new Error("Invalid data URL from image generator");
    return blob;
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch generated image: ${response.status}`);
  }
  const buffer = await response.arrayBuffer();
  const contentType = response.headers.get("content-type") ?? "image/png";
  return new Blob([buffer], { type: contentType });
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`whiteboard-ai-image:${user.id}`, 10, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const topic = clampText(body?.topic, MAX_TOPIC_CHARS).trim();
    if (!topic) {
      return NextResponse.json(
        { error: { message: "مفيش موضوع محدد للصورة. اكتب موضوع الدرس الأول.", code: "BAD_TOPIC" } },
        { status: 400 },
      );
    }
    const chapterTitle = clampText(body?.chapterTitle, MAX_CHAPTER_CHARS).trim();
    const subject = clampText(body?.subject, MAX_SUBJECT_CHARS).trim();

    const prompt = buildWhiteboardImagePrompt({ topic, chapterTitle, subject });

    // حجز كريدت — تكلفة توليد صورة. الموديل الافتراضي OpenRouter flux
    // بيتسعّر كـ image-gen-premium (5 كريدت) في استوديو الصور.
    const cost = getCreditCost("image-gen-premium");
    const guard = await guardAiAccessAndReserve(
      supabase,
      user.id,
      OPENROUTER_IMAGE_MODELS["flux-2-pro"],
      {
        isAnonymous: Boolean(user.is_anonymous),
        agentId: "image_generator",
        cost,
      },
    );
    if (!guard.ok) return guard.response;

    try {
      const image = await generateEducationalImage({
        prompt,
        model: "openrouter-flux",
        size: "1024x1024",
        style: "educational",
        language: "en",
        metering: {
          userId: user.id,
          operationId: null,
          idempotencyKey: guard.refId,
        },
      });

      // رفع الصورة على Supabase Storage — مسار غير قابل للتخمين
      await ensureFileBucket();
      const path = `whiteboard/ai-images/${user.id}/${randomUUID()}.png`;
      const blob = await imageResultToBlob(image.url);
      await uploadObject(path, blob);

      // recording telemetry (fire-and-forget) — inside try block where guard is in scope
      const imageMode = body?.style === "educational" ? "groq" : null; // simplified classification
      await scheduleTelemetryRecording(() => recordAiUsageTelemetry({
        userId: user.id,
        feature: "whiteboard_ai_image",
        operationId: guard.refId,
        attemptNo: 0,
        route: "/api/lesson/whiteboard/ai-image",
        stageIndex: 0,
        lessonId: null, // WhiteboardLesson type has no 'id' field; telemetry field is nullable
        creditsReserved: cost,
        ttsChars: 0,
        sttSeconds: 0,
        imageMode: imageMode,
        cacheHit: false,
        estimatedCostUsd: cost > 0 ? 0.05 : 0,
        refund: false,
        status: "completed",
      }));

      const signedUrl = await readFileUrl(path);

      return NextResponse.json({
        ok: true,
        url: signedUrl,
        path,
        prompt,
        provider: imageProviderFor(image.model),
        model: image.model,
      });
    } catch (error) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.error("whiteboard-ai-image: generation/upload failed:", error);
      return NextResponse.json(
        {
          error: {
            message: "تعذّر توليد الصورة دلوقتي. جرّب تاني شوية.",
            code: "IMAGE_GEN_FAILED",
          },
        },
        { status: 502 },
      );
    }
  } catch (error) {
    console.error("whiteboard-ai-image POST error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع. جرّب تاني.", code: "INTERNAL_ERROR" } },
      { status: 500 },
    );
  }
}

/**
 * GET ?path=… — رابط دائم لصور AI المتولدة.
 * الـ signedUrl بيتجدد في السيرفر عند كل تحميل، فالرابط اللي متخزن جوه
 * draw.src يفضل شغال حتى بعد انتهاء صلاحية الرابط الأصلي.
 * الأمان: المسار لازم يكون جوه مجلد صاحب الطلب بس.
 */
export async function GET(req: Request) {
  const { user, response: authError } = await requireUser("message");
  if (authError || !user) return authError;
  const path = new URL(req.url).searchParams.get("path") ?? "";
  if (!path.startsWith(`whiteboard/ai-images/${user.id}/`)) {
    return NextResponse.json({ error: { message: "مسار غير مسموح.", code: "FORBIDDEN" } }, { status: 403 });
  }
  try {
    const url = await readFileUrl(path);
    return NextResponse.redirect(url);
  } catch {
    return NextResponse.json({ error: { message: "الصورة مش موجودة.", code: "NOT_FOUND" } }, { status: 404 });
  }
}
