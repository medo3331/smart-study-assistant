import { NextResponse } from "next/server";

import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { alertOwnerOfError } from "@/lib/owner/error-alerts";
import { recordAiOperation } from "@/lib/ai/operations";
import { buildMagiclySystemPrompt, getStudentContext } from "@/lib/magicly-ai";
import { GROUNDING_RULES } from "@/lib/ai/lecture-prompts";
import { extractSegments } from "@/lib/ai/lecture-intensive";
import {
  LECTURE_CONTEXT_MAX_CHARS,
  retrieveSegments,
  segmentContext,
} from "@/lib/ai/lecture-chat-context";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";

/* ==========================================================================
   💬 /api/lectures/[id]/chat — شات المحاضرة بنفس جودة المساعد الشخصي
   ============================================================================
   ده بديل النظام القديم اللي كان بيكمّل النص في `systemInstruction` من
   الكلاينت ويرميه على /api/ai/generate — السياق كان بيضيع (أول ٨ آلاف
   حرف بس فعليًا) والردود كانت سطحية ومحصورة.

   ═══ إيه اللي اتصلّح ═══
   ١. **السياق من السيرفر**: التفريغ (أو النص المراجَع) بيتقري من
      `public.lectures` بفلتر المستخدم — الكلاينت مبعتهوش أصلًا.
   ٢. **سياق كامل مش مقصوص**: نص لحد `LECTURE_CONTEXT_MAX_CHARS` —
      كفاية لمحاضرة ساعتين. الأطول من كده بيتخترع باسترجاع بالكلمات
      المفتاحية (بدون embeddings — مافيش بنية جديدة).
   ٣. **نفس محرك المساعد الشخصي**: `buildMagiclySystemPrompt` + سياق
      الطالب (مادة/مرحلة/أسلوب تعلّم/ذاكرة) — فشخصية «ماجيكلي» وأسلوبها
      زي /api/chat بالظبط.
   ٤. **مش محصور في المحاضرة**: سؤال عن المحاضرة = إجابة مسنودة
      بالتوقيتات [S..]. سؤال عام مذاكرة = إجابة كمساعد شخصي عادي —
      من غير ما نرفض أو نقول «مش مذكور في المحاضرة».
   ══════════════════════════════════════════════════════════════════════════ */

/** أقصى عدد رسايل بنمررها للموديل (الأحدث بس) — زي /api/ai/generate. */
const MAX_MESSAGES = 30;
/** أقصى طول لأي رسالة واحدة. */
const MAX_MESSAGE_CHARS = 8000;
/** حد استخدام خفيف لكل مستخدم (نداء AI مدفوع). */
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    // ── ١) المصادقة ──
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    // ── ٢) حد استخدام خفيف ──
    const limited = await checkRateLimit(`lectures:chat:${user.id}`, RATE_LIMIT, RATE_WINDOW_MS, "message");
    if (limited) return limited;

    // ── ٣) الـ body: تاريخ المحادثة كامل ──
    const body = (await request.json().catch(() => null)) as { messages?: unknown } | null;
    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      return NextResponse.json(
        { success: false, error: { code: "NO_MESSAGES", message: "مفيش رسايل مبعوتة." } },
        { status: 400 },
      );
    }
    const safeMessages = (body!.messages as Array<{ role?: unknown; content?: unknown }>)
      .slice(-MAX_MESSAGES)
      .filter(
        (m) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim() !== "",
      )
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: clampText(m.content as string, MAX_MESSAGE_CHARS),
      }));
    if (safeMessages.length === 0) {
      return NextResponse.json(
        { success: false, error: { code: "NO_MESSAGES", message: "الرسايل غير صالحة." } },
        { status: 400 },
      );
    }
    const latestQuestion = safeMessages[safeMessages.length - 1].content;

    // ── ٤) جلب المحاضرة بفلتر المستخدم ──
    // (مش محاضرة؟ نجرب مكتبة المستندات `materials` — نفس سلوك
    //  `/workspace/lesson/[id]`: كل ملف يبقى درس وله شات.)
    const { id } = await ctx.params;
    const { data: lecture, error: fetchError } = await supabase
      .from("lectures")
      .select("id, title, transcript_text, review_status, transcript_reviewed_text, transcript_data")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (fetchError) {
      return NextResponse.json(
        { success: false, error: { code: "LECTURE_NOT_FOUND", message: "الدرس مش موجود في حسابك." } },
        { status: 404 },
      );
    }

    // ── ٥) سياق الدرس — المراجَع أولًا، والمقاطع بتوقيتها ──
    let lessonTitle = "بدون عنوان";
    let contextBody = "";
    let contextNote = "";
    /** true = سياق محاضرة (بتوقيتات [S..]) — false = مستند بنص مسطّح. */
    let timed = false;

    if (lecture) {
      const reviewed =
        lecture.review_status === "completed" && typeof lecture.transcript_reviewed_text === "string"
          ? lecture.transcript_reviewed_text.replace(/\x00/g, "").trim()
          : "";
      const rawText = (typeof lecture.transcript_text === "string" ? lecture.transcript_text : "")
        .replace(/\x00/g, "")
        .trim();
      const fullText = reviewed || rawText;

      const segments = extractSegments(lecture.transcript_data);
      if (segments.length > 0) {
        const totalChars = segments.reduce((sum, s) => sum + s.text.length, 0);
        const chosen =
          totalChars <= LECTURE_CONTEXT_MAX_CHARS
            ? segments
            : retrieveSegments(latestQuestion, segments, LECTURE_CONTEXT_MAX_CHARS);
        contextBody = segmentContext(chosen);
        contextNote =
          totalChars <= LECTURE_CONTEXT_MAX_CHARS
            ? "دي المحاضرة كاملة بتوقيتات مقاطعها."
            : "دي أجزاء الأقرب لسؤال الطالب من المحاضرة (مش المحاضرة كلها).";
        timed = true;
      } else if (fullText) {
        contextBody = fullText.slice(0, LECTURE_CONTEXT_MAX_CHARS);
        contextNote =
          fullText.length > LECTURE_CONTEXT_MAX_CHARS
            ? "ده أول جزء من تفريغ المحاضرة."
            : "ده تفريغ المحاضرة كامل.";
      }
      lessonTitle = (lecture.title ?? "بدون عنوان").slice(0, 200);
    } else {
      const { data: material } = await supabase
        .from("materials")
        .select("title, content, summary, note")
        .eq("id", id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!material) {
        return NextResponse.json(
          { success: false, error: { code: "LECTURE_NOT_FOUND", message: "الدرس مش موجود في حسابك." } },
          { status: 404 },
        );
      }
      const content = (typeof material.content === "string" ? material.content : "")
        .replace(/\x00/g, "")
        .trim();
      if (!content) {
        return NextResponse.json(
          {
            success: false,
            error: { code: "NO_TRANSCRIPT", message: "المستند ده مالوش نص مستخرج لسه." },
          },
          { status: 422 },
        );
      }
      contextBody = content.slice(0, LECTURE_CONTEXT_MAX_CHARS);
      contextNote =
        content.length > LECTURE_CONTEXT_MAX_CHARS
          ? "ده أول جزء من نص المستند."
          : "ده نص المستند كامل.";
      lessonTitle = (material.title ?? "مستند").slice(0, 200);
    }

    if (!contextBody) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "NO_TRANSCRIPT", message: "الدرس ده مالوش نص محفوظ لسه — ولّد التفريغ الأول." },
        },
        { status: 422 },
      );
    }

    // ── ٦) برومبت النظام — نفس محرك المساعد الشخصي + سياق المحاضرة ──
    let baseSystem: string;
    try {
      const studentContext = await getStudentContext(supabase, user.id, {}, latestQuestion);
      baseSystem = buildMagiclySystemPrompt(studentContext, "explain");
    } catch {
      // فشل سياق الطالب مش موضوع يمنع الشات — بنكمل بالهوية الأساسية.
      baseSystem = "أنت «ماجيكلي»، مساعد مذاكرة جامعي صبور بتكتب بالعربية الواضحة المبسطة.";
    }

    const lectureBlock = [
      "═══ درس الطالب الحالي ═══",
      `العنوان: ${lessonTitle}`,
      contextNote,
      "",
      contextBody,
      "",
      "═══ قواعد الإجابة ═══",
      timed
        ? "• سؤال الطالب عن محتوى المحاضرة؟ جاوب مسنودًا على النص أعلاه **بس**، واذكر في آخر الرد أرقام المقاطع اللي اعتمدت عليها في سطر زي: «المصادر: S12، S15»."
        : "• سؤال الطالب عن محتوى المستند؟ جاوب مسنودًا على النص أعلاه **بس** — مافيش تخمين.",
      "• سؤال عام عن المادة أو المذاكرة (مش في الدرس)؟ جاوبه كمساعد شخصي عادي — ووضّح بجملة إن دي معلومة من بره الدرس.",
      "• مافيش تخمين: أرقام ومصطلحات وأسماء من الدرس لازم تكون في النص أعلاه حرفيًا.",
      GROUNDING_RULES,
      "• لو الطالب طلب توقيت معين، استخدم أرقام المقاطع [S..] زي ما هي.",
    ].join("\n");

    const system = `${baseSystem}\n\n${lectureBlock}`;

    // ── ٧) النداء — نفس راوتر /api/ai/generate ──
    const usage = resolveUsageRequestContext(request, user.id, { feature: "lecture_chat" });

    // 💳 محاسبة مركزية: حجز كريدت قبل نداء المزود (كاتالوج ai_chat = 1)،
    // والفشل يسترجع — المزود لا يُستدعى إطلاقًا عند فشل الحجز.
    const guard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
      isAnonymous: Boolean(user.is_anonymous),
      cost: getCreditCost("chat"),
    });
    if (!guard.ok) return guard.response;

    let completion;
    try {
      completion = await aiRouter.completeChat(
        "chat",
        {
          messages: [{ role: "system", content: system }, ...safeMessages],
          temperature: 0.7,
        },
        usage,
      );
    } catch (error) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      if (!(error instanceof AiProviderError)) throw error;
      const isRate = error.status === 429;
      alertOwnerOfError({
        route: "/api/lectures/[id]/chat",
        code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
        httpStatus: isRate ? 429 : 502,
        message: error.message,
        provider: error.provider,
        userId: user.id,
        userEmail: user.email ?? undefined,
      });
      return NextResponse.json(
        {
          success: false,
          error: {
            code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
            message: isRate
              ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
              : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.",
          },
        },
        { status: isRate ? 429 : 502 },
      );
    }

    await recordAiOperation(supabase, {
      userId: user.id,
      provider: completion.provider,
      model: completion.model,
      taskType: "chat",
      status: "completed",
      usage: completion.usage,
      contentLength: completion.content.length,
    });

    return NextResponse.json({
      success: true,
      choices: [{ message: { role: "assistant", content: completion.content } }],
      ...(completion.provider ? { provider: completion.provider } : {}),
      ...(completion.model ? { model: completion.model } : {}),
    });
  } catch (error) {
    console.error("lectures/[id]/chat: خطأ غير متوقع", error);
    return NextResponse.json(
      { success: false, error: { code: "INTERNAL_ERROR", message: "حصل خطأ غير متوقع. حاول تاني." } },
      { status: 500 },
    );
  }
}
