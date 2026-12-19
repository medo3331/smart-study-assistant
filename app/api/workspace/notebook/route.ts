import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { refreshModelStateCache } from "@/lib/ai/model-state";
import { summarizeProviderFailure } from "@/lib/ai/errors";
import {
  isNotebookAiError,
  loadNotebookSources,
  runNotebookAsk,
  runNotebookTextTool,
} from "@/lib/workspace/notebook-server";
import { runNotebookPodcast } from "@/lib/workspace/podcast-server";
import {
  NOTEBOOK_ACTIONS,
  estimateNotebookOperation,
  normalizeNotebookHistory,
  type NotebookAction,
  type NotebookDialect,
  type PodcastLength,
} from "@/lib/workspace/notebook-core";

export const maxDuration = 300;

function aiErrorResponse(error: unknown) {
  if (!isNotebookAiError(error)) return null;
  const failure = summarizeProviderFailure(error);
  const isRate = failure.status === 429 || failure.allRateLimited;
  const isUnavailable = failure.status === 503 || failure.status === 504 || failure.hasTimeout;
  return NextResponse.json(
    {
      error: {
        message: isRate
          ? "كل الموديلات مشغولة دلوقتي — جرّب بعد شوية."
          : "حصل خطأ أثناء معالجة طلب النوت بوك. حاول تاني.",
        code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
        providerStatus: failure.status,
      },
    },
    { status: isUnavailable ? 503 : isRate ? 429 : 502 },
  );
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body?.action as NotebookAction;
    if (!NOTEBOOK_ACTIONS.includes(action)) {
      return NextResponse.json({ error: { message: "أداة النوت بوك غير صالحة.", code: "BAD_ACTION" } }, { status: 400 });
    }
    const limited = await checkRateLimit(`workspace:notebook:${action}:${user.id}`, 30, 60_000, "message");
    if (limited) return limited;

    const loaded = await loadNotebookSources(supabase, user.id, body?.sourceIds);
    if (!loaded.ok) {
      return NextResponse.json({ error: { code: loaded.code, message: loaded.message } }, { status: loaded.status });
    }

    const podcastLength: PodcastLength = body?.length === "medium" ? "medium" : "short";
    if (body?.estimateOnly === true) {
      return NextResponse.json({
        ok: true,
        estimate: estimateNotebookOperation(action, loaded.sources, podcastLength),
        sourceCount: loaded.sources.length,
      });
    }

    await refreshModelStateCache();
    const customPrompt = typeof body?.customPrompt === "string" ? body.customPrompt.slice(0, 500) : "";
    const question = typeof body?.question === "string" ? body.question.trim().slice(0, 2_000) : "";

    if (action === "podcast") {
      const dialect: NotebookDialect = body?.dialect === "ar" ? "ar" : "eg";
      const result = await runNotebookPodcast({
        req,
        supabase,
        userId: user.id,
        sources: loaded.sources,
        dialect,
        length: podcastLength,
        customPrompt,
        isAnonymous: Boolean(user.is_anonymous),
      });
      if (!result.ok) return result.response;
      return NextResponse.json(result);
    }

    if (action === "ask") {
      if (!question) return NextResponse.json({ error: { message: "مفيش سؤال.", code: "NO_QUESTION" } }, { status: 400 });
      const history = normalizeNotebookHistory(body?.history);
      const result = await runNotebookAsk({ req, supabase, userId: user.id, question, sources: loaded.sources, history });
      if (!result.ok) return result.response;
      return NextResponse.json(result);
    }

    if (action === "question" && !question) {
      return NextResponse.json({ error: { message: "اكتب السؤال عن الملف أولًا.", code: "NO_QUESTION" } }, { status: 400 });
    }
    const result = await runNotebookTextTool({
      req,
      supabase,
      userId: user.id,
      action,
      sources: loaded.sources,
      question,
      customPrompt,
    });
    if (!result.ok) return result.response;
    return NextResponse.json(result);
  } catch (error) {
    const mapped = aiErrorResponse(error);
    if (mapped) return mapped;
    console.error("workspace/notebook error:", error);
    const message = error instanceof Error && error.message === "PODCAST_SCRIPT_INCOMPLETE"
      ? "السكريبت طلع ناقص. جرّب تاني."
      : error instanceof Error && error.message === "ARABIC_GROQ_TTS_NOT_CONFIGURED"
        ? "صوت العربية غير متاح حاليًا. جرّب بعد ضبط مزوّد الصوت."
        : "حصل خطأ غير متوقع في النوت بوك.";
    return NextResponse.json({ error: { message, code: "NOTEBOOK_ERROR" } }, { status: 500 });
  }
}
