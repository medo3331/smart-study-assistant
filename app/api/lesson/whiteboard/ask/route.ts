/**
 * /api/lesson/whiteboard/ask — سؤال الطالب عن الرسم نفسه على السبورة (P6).
 *
 * الطالب بيسأل «ده إيه؟» / «ليه الرسم طلع كده؟» والموديل — vision لو الكلاينت
 * بعت صورة السبورة — بيجاوب **معتمداً على الرسم نفسه** + سياق الدرس،
 * باللهجة المصرية من شخصية مدرّس ماجيك.
 *
 * · Body: { question, boardImage?: dataURL PNG، topic?, chapterTitles? }.
 * · نفس حماية الكريدت والـ rate limit زي feedback route
 *   (حجز/استرجاع idempotent — الفشل ⇒ استرجاع تلقائي).
 * · لو الصورة موجودة بس مفيش موديل رؤية متاح ⇒ fallback نصي آمن
 *   (السؤال يتجاوب من سياق الدرس).
 * · الرد: { ok: true, answer } — نص plain مش JSON.
 */
import { NextResponse } from "next/server";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { recordAiUsageTelemetry, scheduleTelemetryRecording } from "@/lib/ai/usage-telemetry";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import {
  buildAskMessages,
  parseAskResponse,
  readAskQuestion,
  readChapterTitles,
} from "@/lib/lesson/whiteboard/ask";
import { readBoardImage } from "@/lib/lesson/whiteboard/vision-handwriting";

export const maxDuration = 60;

function badRequest(message: string, code: string) {
  return NextResponse.json({ error: { message, code } }, { status: 400 });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`whiteboard-ask:${user.id}`, 20, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

    const question = readAskQuestion(body?.question);
    if (!question) return badRequest("اكتب سؤالك الأول.", "BAD_QUESTION");

    // 🖼️ صورة السبورة اختيارية — data URL PNG validated.
    const rawBoardImage = body?.boardImage;
    const parsedBoardImage = readBoardImage(rawBoardImage);
    if (rawBoardImage !== undefined && rawBoardImage !== null && !parsedBoardImage) {
      return badRequest("صورة السبورة مش صالحة — ابعت PNG أصغر من 2MB.", "BAD_IMAGE");
    }

    const topic = typeof body?.topic === "string" ? body.topic.trim().slice(0, 200) : "";
    const chapterTitles = readChapterTitles(body?.chapterTitles);

    // كريدت واحد لكل سؤال — نفس فلسفة feedback route.
    const cost = getCreditCost("whiteboard-ask");
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };

    // المسار النصي (القديم) — بيتحسب دايمًا كفallback آمن.
    const textCandidates = routeCandidates("whiteboard_tutor");
    let candidates = textCandidates;
    let accessible = await filterAccessibleModels(candidates, hasEnt);

    // لو الصورة موجودة: ندور على موديل رؤية؛ لو مفيش متاح ⇒ fallback نصي.
    let boardImage: string | null = null;
    if (parsedBoardImage) {
      const visionCandidates = routeCandidates("whiteboard_tutor", new Date(), { hasImage: true });
      const visionAccessible = await filterAccessibleModels(visionCandidates, hasEnt);
      if (visionAccessible.length > 0) {
        boardImage = parsedBoardImage;
        candidates = visionCandidates;
        accessible = visionAccessible;
      }
    }
    const useVision = boardImage !== null;

    if (accessible.length === 0 && candidates.length > 0) {
      return NextResponse.json(
        { error: { message: "الميزة دي محتاجة صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
        { status: 403 }
      );
    }
    const guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b", {
      cost,
    });
    if (!guard.ok) return guard.response;

    const usage = resolveUsageRequestContext(req, user.id, { feature: "lesson-whiteboard" });
    const messages = buildAskMessages({ question, topic, chapterTitles, boardImage: useVision ? boardImage : null });

    let completion: Awaited<ReturnType<typeof aiRouter.completeChat>>;
    try {
      completion = await aiRouter.completeChat("whiteboard_tutor", {
        messages,
        temperature: 0.3,
        maxTokens: 900,
        usage,
      });
    } catch (error) {
      // فشل مؤقت (429/413) ⇒ انتظار قصير ومحاولة مضغوطة — بعدها فشل نهائي مع استرجاع.
      const status = error instanceof AiProviderError ? error.status : 0;
      if (status !== 429 && status !== 413) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        console.warn("whiteboard-ask: فشل غير مؤقت — اترجّع الكريدت:", error);
        return NextResponse.json(
          { error: { message: "مدرّس ماجيك مش متاح دلوقتي — جرّب تاني شوية.", code: "AI_UNAVAILABLE" } },
          { status: 502 }
        );
      }
      console.warn(`whiteboard-ask: ضغط على المزود (HTTP ${status}) — انتظار ومحاولة مضغوطة.`);
      await wait(status === 429 ? 8_000 : 2_000);
      try {
        completion = await aiRouter.completeChat("whiteboard_tutor", {
          messages,
          temperature: 0.3,
          maxTokens: 700,
          usage,
        });
      } catch (retryError) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        console.warn("whiteboard-ask: المحاولة التانية فشلت — اترجّع الكريدت:", retryError);
        return NextResponse.json(
          { error: { message: "المزود مضايق دلوقتي — جرّب بعد دقيقة.", code: "AI_RATE_LIMITED" } },
          { status: 502 }
        );
      }
    }

    let answer: string;
    try {
      answer = parseAskResponse(completion.content ?? "");
    } catch {
      // رد فاضي ⇒ محاولة أخيرة.
      console.warn("whiteboard-ask: الرد فاضي — إعادة محاولة واحدة.");
      await wait(4_000);
      try {
        completion = await aiRouter.completeChat("whiteboard_tutor", {
          messages,
          temperature: 0.2,
          maxTokens: 700,
          usage,
        });
        answer = parseAskResponse(completion.content ?? "");
      } catch (retryError) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        console.warn("whiteboard-ask: فشل التحقق بعد المحاولتين — اترجّع الكريدت:", retryError);
        return NextResponse.json(
          { error: { message: "الخدمة رجعت رد غير صالح — جرّب تاني كمان شوية.", code: "INVALID_AI_OUTPUT" } },
          { status: 502 }
        );
      }
    }

    // recording telemetry (fire-and-forget)
    await scheduleTelemetryRecording(() => recordAiUsageTelemetry({
      userId: user.id,
      feature: "whiteboard_ask",
      operationId: guard.refId,
      attemptNo: 0,
      route: "/api/lesson/whiteboard/ask",
      stageIndex: 0,
      lessonId: null,
      creditsReserved: cost,
      ttsChars: 0,
      sttSeconds: 0,
      imageMode: null,
      cacheHit: false,
      estimatedCostUsd: cost > 0 ? 0.01 : 0,
      refund: false,
      status: "completed",
    }))

    return NextResponse.json({ ok: true, answer });
  } catch (error) {
    console.error("whiteboard-ask POST error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء الإجابة.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}
