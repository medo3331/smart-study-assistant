import type { SupabaseClient } from "@supabase/supabase-js";
import { aiRouter } from "@/lib/ai/router";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { ttsCreditCost } from "@/lib/ai/credit-pricing";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { deleteObject, ensureFileBucket, readFileUrl, uploadObject } from "@/lib/files/storage";
import { DEFAULT_TTS_FALLBACK_VOICE_ID, DEFAULT_TTS_VOICE_ID, synthesizeSpeech } from "@/lib/voice/synthesize";
import {
  buildNotebookContext,
  estimateNotebookOperation,
  parsePodcastScript,
  podcastScriptInstructions,
  podcastTtsChars,
  type NotebookDialect,
  type NotebookSource,
  type PodcastLength,
  type PodcastLine,
} from "./notebook-core";

export interface PodcastSegment extends PodcastLine {
  url: string;
  format: "mp3" | "wav";
  provider: "elevenlabs" | "groq";
}

export async function runNotebookPodcast(input: {
  req: Request;
  supabase: SupabaseClient;
  userId: string;
  sources: NotebookSource[];
  dialect: NotebookDialect;
  length?: PodcastLength;
  customPrompt?: string;
  isAnonymous?: boolean;
}) {
  const { req, supabase, userId, sources, dialect, length = "short", customPrompt, isAnonymous } = input;
  const requestId = crypto.randomUUID();
  const estimate = estimateNotebookOperation("podcast", sources, length);
  const usage = resolveUsageRequestContext(req, userId);
  const scriptGuard = await guardAiAccessAndReserve(supabase, userId, "chat", {
    isAnonymous: Boolean(isAnonymous),
    cost: estimate.aiCredits,
    refId: `notebook-podcast-script:${userId}:${requestId}`,
  });
  if (!scriptGuard.ok) return { ok: false as const, response: scriptGuard.response };

  let ttsRefId: string | null = null;
  const uploadedPaths: string[] = [];
  try {
    const notebookContext = buildNotebookContext(sources);
    const context = notebookContext.text;
    const completion = await aiRouter.completeChat("chat", {
      messages: [
        {
          role: "system",
          content: "أنت كاتب سكريبتات بودكاست تعليمي دقيق. تُلخّص فقط المصادر المرفقة ولا تخترع معلومات.",
        },
        {
          role: "user",
          content: `${podcastScriptInstructions(dialect, customPrompt, length)}\n\n--- المصادر ---\n${context}`,
        },
      ],
      temperature: 0.4,
      maxTokens: length === "medium" ? 2_800 : 1_800,
      usage,
    });
    const lines = parsePodcastScript(completion.content, length);
    const scriptChars = lines.reduce((sum, line) => sum + line.text.length, 0);
    const ttsChars = podcastTtsChars(lines);
    const ttsCost = ttsCreditCost(ttsChars);
    const ttsGuard = await guardAiAccessAndReserve(supabase, userId, "eleven_multilingual_v2", {
      isAnonymous: Boolean(isAnonymous),
      cost: ttsCost,
      refId: `notebook-podcast-tts:${userId}:${requestId}`,
    });
    if (!ttsGuard.ok) {
      await refundAiCreditIfNeeded(supabase, userId, scriptGuard.refId);
      return { ok: false as const, response: ttsGuard.response };
    }
    ttsRefId = ttsGuard.refId;

    await ensureFileBucket();
    const segments: PodcastSegment[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const host = line.speaker === "مذيع";
      const voiceId = host
        ? process.env.ELEVENLABS_PODCAST_HOST_VOICE_ID?.trim() || process.env.ELEVENLABS_TTS_VOICE_ID?.trim() || DEFAULT_TTS_VOICE_ID
        : process.env.ELEVENLABS_PODCAST_GUEST_VOICE_ID?.trim() || DEFAULT_TTS_FALLBACK_VOICE_ID;
      const fallbackVoiceId = host
        ? process.env.ELEVENLABS_PODCAST_GUEST_VOICE_ID?.trim() || DEFAULT_TTS_FALLBACK_VOICE_ID
        : process.env.ELEVENLABS_PODCAST_HOST_VOICE_ID?.trim() || process.env.ELEVENLABS_TTS_VOICE_ID?.trim() || DEFAULT_TTS_VOICE_ID;
      const speech = await synthesizeSpeech(`${line.speaker}: ${line.text}`, {
        voiceId,
        fallbackVoiceId,
      });
      const path = `podcasts/${userId}/${requestId}/${index}.${speech.format}`;
      await uploadObject(path, new Blob([new Uint8Array(speech.bytes)], { type: speech.format === "mp3" ? "audio/mpeg" : "audio/wav" }));
      uploadedPaths.push(path);
      const url = await readFileUrl(path);
      segments.push({ ...line, url, format: speech.format, provider: speech.provider });
    }

    await recordAiOperation(supabase, {
      userId,
      provider: completion.provider,
      model: completion.model,
      taskType: "chat",
      status: "completed",
      usage: completion.usage,
      contentLength: completion.content.length,
    }).catch(() => {});
    return {
      ok: true as const,
      lines,
      segments,
      script: lines.map((line) => `${line.speaker}: ${line.text}`).join("\n"),
      dialect,
      chars: scriptChars,
      ttsChars,
      cost: { ai: estimate.aiCredits, tts: ttsCost, total: estimate.aiCredits + ttsCost },
      estimatedCost: estimate.totalCredits,
      truncated: notebookContext.truncated,
      truncatedTitles: notebookContext.truncatedTitles,
      providers: [...new Set(segments.map((segment) => segment.provider))],
    };
  } catch (error) {
    if (ttsRefId) await refundAiCreditIfNeeded(supabase, userId, ttsRefId).catch(() => {});
    await refundAiCreditIfNeeded(supabase, userId, scriptGuard.refId).catch(() => {});
    await Promise.all(uploadedPaths.map((path) => deleteObject(path)));
    throw error;
  }
}
