import { NextResponse } from "next/server";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { aiRouter, AiRouteError } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { summarizeProviderFailure } from "@/lib/ai/errors";
import { refreshModelStateCache } from "@/lib/ai/model-state";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { recordAiOperation } from "@/lib/ai/operations";

// كل شريحة من الملف ممكن تاخد fallback على مزوّد تاني؛ مهلة كافية تمنع 502
// من دالة Vercel قبل ما الراوتر يكمّل الإجابة.
export const maxDuration = 300;

/**
 * /api/ai/notebook-ask — شات الدفتر على الملفات الكبيرة:
 *
 * بدل ما نبعث الملف كامل (بيترفض فوق ميزانية المزود)، الملف بيتقطّع على
 * شرائح آمنة (~9k حرف ≈ 3k توكن)، كل شريحة بتتسأل على حدة جوه
 * **aiRouter.completeChat** — فـنظام الـ fallback بين الموديلات/Mzoddin
 * (408/429/5xx) بيشتغل أوتوماتيكي لكل شريحة، وإجابات الشرائح بتتجمع في
 * إجابة موحّدة في طلب أخير صغير.
 *
 * 💳 العملية كلها بكريدت واحد (حجز واحد + استرجاع عند الفشل)، وعدد الشرائح
 *    بيتعرض في الاستجابة للشفافية.
 */

/** حجم الشريحة — تحت ميزانية Groq المجاني بسهولة مع السؤال والـ system. */
const CHUNK_CHARS = 9000;
/** أقصى شرائح للطلب الواحد — حماية من طلبات طويلة أوي. */
const MAX_CHUNKS = 8;
/** سقف إجابة كل شريحة في الطلب التجميعي. */
const CHUNK_ANSWER_CAP = 1500;
/** لو المحتوى الكلي أقل من ده — طلب عادي من غير تقطيع. */
const SINGLE_PASS_MAX = 12000;

type SourceInput = { title?: unknown; content?: unknown };

function splitChunks(title: string, content: string): { title: string; index: number; text: string }[] {
  const chunks: { title: string; index: number; text: string }[] = [];
  for (let i = 0; i < content.length && chunks.length < MAX_CHUNKS; i += CHUNK_CHARS) {
    chunks.push({ title, index: chunks.length + 1, text: content.slice(i, i + CHUNK_CHARS) });
  }
  return chunks;
}

export async function POST(req: Request) {
  const reserved = { refId: null as string | null };
  let supabaseCtx: Awaited<ReturnType<typeof createClient>> | null = null;
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;
    supabaseCtx = supabase;

    const limited = await checkRateLimit(`ai:notebook-ask:${user.id}`, 20, 60_000, "message");
    if (limited) return limited;

    await refreshModelStateCache();

    const body = (await req.json().catch(() => null)) as {
      question?: unknown;
      sources?: unknown;
    } | null;
    const question = typeof body?.question === "string" ? body.question.trim().slice(0, 2000) : "";
    if (!question) {
      return NextResponse.json({ error: { message: "مفيش سؤال." } }, { status: 400 });
    }
    if (!Array.isArray(body?.sources) || body.sources.length === 0) {
      return NextResponse.json({ error: { message: "مفيش مصادر." } }, { status: 400 });
    }

    /* تجهيز الشرائح — المصادر الكبيرة بتتقسّم، والصغيرة بتيجي زي ما هي */
    const chunks: { title: string; index: number; text: string }[] = [];
    let truncatedSources = 0;
    for (const raw of body.sources as SourceInput[]) {
      const title = typeof raw?.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 200) : "مصدر";
      const content = typeof raw?.content === "string" ? raw.content : "";
      if (!content.trim()) continue;
      if (content.length <= CHUNK_CHARS) {
        chunks.push({ title, index: 1, text: content });
      } else {
        const parts = splitChunks(title, content);
        if (parts.length >= MAX_CHUNKS && content.length > parts.length * CHUNK_CHARS) truncatedSources += 1;
        chunks.push(...parts);
      }
      if (chunks.length >= MAX_CHUNKS) break;
    }
    if (chunks.length === 0) {
      return NextResponse.json({ error: { message: "المصادر فاضية." } }, { status: 400 });
    }

    const totalChars = chunks.reduce((s, c) => s + c.text.length, 0);
    const usage = resolveUsageRequestContext(req, user.id);

    /* 💳 حجز كريدت واحد للعملية كلها */
    const guard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
      isAnonymous: Boolean(user.is_anonymous),
      cost: getCreditCost("chat"),
    });
    if (!guard.ok) return guard.response;
    reserved.refId = guard.refId;

    const SYSTEM_CHUNK =
      "أنت مساعد ماجيكلي جوه دفتر NotebookLM. تجاوب على سؤال الطالب **من الشريحة المرفقة فقط** " +
      "(شريحة من ملف «{title}»). من غير معلومات خارجية. لو الشريحة مش كافية للإجابة قول بوضوح " +
      "«المحتوي في الشريحة دي مش كافي» بدل ما تخمّن. اذكر اسم الملف في الآخر.";

    const chunkAnswers: { title: string; index: number; answer: string }[] = [];
    let lastModel = "unknown";
    let lastProvider = "router";

    for (const chunk of chunks) {
      const completion = await aiRouter.completeChat("chat", {
        messages: [
          { role: "system", content: SYSTEM_CHUNK.replace("{title}", chunk.title) },
          {
            role: "user",
            content: `سؤال الطالب: ${question}\n\n--- شريحة ${chunk.index} من «${chunk.title}» ---\n${chunk.text}\n--- نهاية الشريحة ---`,
          },
        ],
        temperature: 0.3,
        usage,
      });
      if (completion.model) lastModel = completion.model;
      lastProvider = completion.provider;
      chunkAnswers.push({ title: chunk.title, index: chunk.index, answer: completion.content.slice(0, 4000) });
    }

    /* الإجابة النهائية — لو شريحة واحدة نطلّع زي ما هي، ولّا نجمع */
    let answer: string;
    if (chunkAnswers.length === 1) {
      answer = chunkAnswers[0].answer;
    } else {
      const combined = chunkAnswers
        .map((c) => `### ${c.title} (شريحة ${c.index})\n${c.answer.slice(0, CHUNK_ANSWER_CAP)}`)
        .join("\n\n")
        .slice(0, 12000);
      const finalCompletion = await aiRouter.completeChat("chat", {
        messages: [
          {
            role: "system",
            content:
              "أنت مساعد ماجيكلي. جيالك إجابات على نفس سؤال الطالب من شرائح ملفاته. " +
              "اجمعهم في **إجابة موحّدة وواضحة بالعربية**: الفكرة الأساسية أولًا، وبعدها التفاصيل حسب أهمية كل شريحة. " +
              "شيل التكرار، واذكر أسماء الملفات. من غير معلومات خارجية.",
          },
          { role: "user", content: `سؤال الطالب: ${question}\n\n--- إجابات الشرائح ---\n${combined}\n--- نهاية الإجابات ---` },
        ],
        temperature: 0.3,
        usage,
      });
      if (finalCompletion.model) lastModel = finalCompletion.model;
      lastProvider = finalCompletion.provider;
      answer = finalCompletion.content;
    }

    await recordAiOperation(supabase, {
      userId: user.id,
      provider: lastProvider,
      model: lastModel,
      taskType: "chat",
      status: "completed",
      contentLength: answer.length,
    });

    return NextResponse.json({
      answer,
      model: lastModel ?? null,
      chunks: chunkAnswers.length,
      truncatedSources,
      totalChars,
      singlePass: totalChars <= SINGLE_PASS_MAX,
    });
  } catch (error) {
    /* الفشل بعد الحجز ⇒ استرجاع الكريدت (نفس عقد /api/ai/generate) */
    if (reserved.refId && supabaseCtx) {
      const { data: { user } } = await supabaseCtx.auth.getUser().catch(() => ({ data: { user: null } }));
      if (user) await refundAiCreditIfNeeded(supabaseCtx, user.id, reserved.refId).catch(() => {});
    }
    if (error instanceof AiProviderError || error instanceof AiRouteError) {
      const failure = summarizeProviderFailure(error);
      const providerStatus = failure.status;
      const isRate = providerStatus === 429 || failure.allRateLimited;
      const isUnavailable = providerStatus === 503 || providerStatus === 504 || failure.hasTimeout;
      const provider = error instanceof AiProviderError ? error.provider : failure.attempts[0]?.provider;
      return NextResponse.json(
        {
          error: {
            message: isRate
              ? "كل الموديلات مشغولة دلوقتي — جرّب بعد شوية."
              : "حصل خطأ أثناء المعالجة. حاول تاني.",
            code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
            provider,
            providerStatus,
          },
        },
        { status: isUnavailable ? 503 : isRate ? 429 : 502 },
      );
    }
    console.error("notebook-ask failed:", error);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع." } }, { status: 500 });
  }
}
