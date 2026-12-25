/**
 * /api/lesson/whiteboard/feedback — فهم وتصحيح كتابة الطالب (P3+P4) + قراءة خط اليد بالرؤية (P1).
 *
 * الطالب بيحل على السبورة بالقلم ⇒ الكلاينت بيبعت خطوطه (annotations) هنا،
 * ومدرّس ماجيك بيقراها ويرد بعلامات (marks) ورسوم توضيحية (overlays)
 * بتترسم على نفس اللوحة فوق كتابته.
 *
 * 🖼️ P1: الكلاينت ممكن يبعث كمان `boardImage` (data URL PNG للسبورة).
 * لو موجودة وموديل رؤية متاح في الـ registry ⇒ الموديل بيقرا خط الطالب
 * والرسومات من الصورة نفسها (رسائل vision). لو مفيش vision candidate
 * متاح ⇒ fallback للمسار النصي القديم عادي.
 *
 * المحاسبة: كريدت واحد لكل نداء عبر الـ guard الموحد (حجز/استرجاع idempotent).
 * الفشل ⇒ استرجاع تلقائي — مافيش كريدت على رد بايظ.
 */
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { resolveServiceTier } from "@/lib/ai/service-registry";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import {
  buildFeedbackMessages,
  parseFeedbackResponse,
  type FeedbackMode,
} from "@/lib/lesson/whiteboard/feedback";
import {
  buildVisionFeedbackMessages,
  readBoardImage,
} from "@/lib/lesson/whiteboard/vision-handwriting";
import { readWhiteboardAnnotations } from "@/lib/lesson/whiteboard/types";
export const maxDuration = 60;

const MODES: FeedbackMode[] = ["understand", "check", "exam_check"];

function badRequest(message: string, code: string) {
  return NextResponse.json({ error: { message, code } }, { status: 400 });
}

async function loadDay(supabase: SupabaseClient, userId: string, dayId: string) {
  const { data } = await supabase
    .from("study_days")
    .select("id, topic, config_id")
    .eq("id", dayId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

async function loadSubject(supabase: SupabaseClient, configId: unknown): Promise<string> {
  if (typeof configId !== "string" || !configId) return "";
  const { data } = await supabase
    .from("study_configs")
    .select("subject")
    .eq("id", configId)
    .maybeSingle();
  return typeof data?.subject === "string" ? data.subject.trim().slice(0, 120) : "";
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`whiteboard-feedback:${user.id}`, 20, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const dayId = typeof body?.dayId === "string" ? body.dayId.trim().slice(0, 64) : "";
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    const mode = MODES.includes(body?.mode as FeedbackMode) ? (body?.mode as FeedbackMode) : null;
    if (!mode) return badRequest("وضع التصحيح غير معروف.", "BAD_MODE");

    const annotations = readWhiteboardAnnotations(body?.annotations);
    if (!annotations) {
      return badRequest("مفيش كتابة صالحة على السبورة — اكتب حاجة الأول.", "NO_ANNOTATIONS");
    }

    const question = typeof body?.question === "string" ? body.question.trim().slice(0, 400) : "";
    const chapterTitles = Array.isArray(body?.chapterTitles)
      ? (body?.chapterTitles as unknown[])
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 120))
          .slice(0, 12)
      : [];
    /** 🧠 نقاط ضعف سابقة (تدريس تكيفي) — الكلاينت بيبعتها من ذاكرة اللوحة. */
    const previousWeakSpots = Array.isArray(body?.previousWeakSpots)
      ? (body?.previousWeakSpots as unknown[])
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 140))
          .slice(0, 5)
      : [];

    // 🖼️ P1 — صورة السبورة اختيارية: data URL PNG للسبورة مع كتابة الطالب.
    // غايبة ⇒ المسار النصي القديم عادي؛ موجودة وباطلة ⇒ 400.
    const rawBoardImage = body?.boardImage;
    const parsedBoardImage = readBoardImage(rawBoardImage);
    if (rawBoardImage !== undefined && rawBoardImage !== null && !parsedBoardImage) {
      return badRequest("صورة السبورة مش صالحة — ابعت PNG أصغر من 2MB.", "BAD_IMAGE");
    }

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }
    const topic = typeof day.topic === "string" && day.topic.trim() ? day.topic.trim().slice(0, 200) : "الدرس";
    const subject = await loadSubject(supabase, day.config_id);

    // كريدت واحد لكل نداء تصحيح — أرخص من توليد السبورة (نداء واحد قصير).
    const cost = getCreditCost("whiteboard-feedback");
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };

    // المسار النصي (القديم) — بيتحسب دايمًا كفallback آمن.
    const textCandidates = routeCandidates("whiteboard_tutor");
    let candidates = textCandidates;
    let accessible = await filterAccessibleModels(candidates, hasEnt);

    // 🖼️ P1 — لو الصورة موجودة: ندور على موديل رؤية من الـ registry.
    // لو مفيش vision candidate متاح ⇒ candidates/accessible يفضلو النصي (fallback آمن).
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
    // Builder واحد للمسارين: الرؤية لو الصورة موجودة وموديل رؤية متاح،
    // وإلا المسار النصي القديم حرفيًا كما هو (withChapters=false = النسخة المضغوطة).
    const buildMessages = (withChapters: boolean) =>
      useVision && boardImage
        ? buildVisionFeedbackMessages({
            mode,
            topic,
            subject,
            question,
            chapterTitles: withChapters ? chapterTitles : [],
            previousWeakSpots,
            boardImage,
          })
        : buildFeedbackMessages({
            mode,
            topic,
            subject,
            question,
            ...(withChapters ? { chapterTitles } : {}),
            previousWeakSpots,
            annotations,
          });

    const messages = buildMessages(true);

    let completion: Awaited<ReturnType<typeof aiRouter.completeChat>>;
    try {
      completion = await aiRouter.completeChat("whiteboard_tutor", {
        messages,
        temperature: 0.2,
        maxTokens: 1_800,
        usage,
      });
    } catch (error) {
      // فشل مؤقت (429/413) ⇒ انتظار قصير ومحاولة مضغوطة — بعدها فشل نهائي مع استرجاع.
      const status = error instanceof AiProviderError ? error.status : 0;
      if (status !== 429 && status !== 413) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        console.warn("whiteboard-feedback: فشل غير مؤقت — اترجّع الكريدت:", error);
        return NextResponse.json(
          { error: { message: "مدرّس ماجيك مش متاح دلوقتي — جرّب تاني شوية.", code: "AI_UNAVAILABLE" } },
          { status: 502 }
        );
      }
      console.warn(`whiteboard-feedback: ضغط على المزود (HTTP ${status}) — انتظار ومحاولة مضغوطة.`);
      await wait(status === 429 ? 8_000 : 2_000);
      try {
        completion = await aiRouter.completeChat("whiteboard_tutor", {
          // النسخة المضغوطة: من غير عناوين الفصول — الكتابة هي الأساس.
          messages: buildMessages(false),
          temperature: 0.2,
          maxTokens: 1_400,
          usage,
        });
      } catch (retryError) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        console.warn("whiteboard-feedback: المحاولة التانية فشلت — اترجّع الكريدت:", retryError);
        return NextResponse.json(
          { error: { message: "المزود مضايق دلوقتي — جرّب بعد دقيقة.", code: "AI_RATE_LIMITED" } },
          { status: 502 }
        );
      }
    }

    let parsed;
    try {
      parsed = parseFeedbackResponse(completion.content ?? "");
    } catch {
      // الرد مش JSON صالح ⇒ محاولة أخيرة بنفس البرومبت (الموديل بيتريق أحيانًا).
      console.warn("whiteboard-feedback: الرد مش JSON صالح — إعادة محاولة واحدة.");
      await wait(4_000);
      try {
        completion = await aiRouter.completeChat("whiteboard_tutor", {
          messages: buildMessages(false),
          temperature: 0.1,
          maxTokens: 1_400,
          usage,
        });
        parsed = parseFeedbackResponse(completion.content ?? "");
      } catch (retryError) {
        await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
        console.warn("whiteboard-feedback: فشل التحقق بعد المحاولتين — اترجّع الكريدت:", retryError);
        return NextResponse.json(
          { error: { message: "الخدمة رجعت صيغة غير صالحة — جرّب تاني كمان شوية.", code: "INVALID_AI_OUTPUT" } },
          { status: 502 }
        );
      }
    }

    return NextResponse.json({
      ok: true,
      commentary: parsed.commentary,
      marks: parsed.marks,
      overlays: parsed.overlays,
      feedback: parsed.feedback,
      degraded: false,
    });
  } catch (error) {
    console.error("whiteboard-feedback POST error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء التصحيح.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}
