import { getCreditCost, ttsCreditCost } from "@/lib/ai/credit-pricing";

export const NOTEBOOK_ACTIONS = [
  "ask",
  "summary",
  "flashcards",
  "quiz",
  "board",
  "prompt",
  "extract",
  "analyze",
  "question",
  "podcast",
] as const;

export type NotebookAction = (typeof NOTEBOOK_ACTIONS)[number];
export type NotebookDialect = "ar" | "eg";

export interface NotebookSource {
  id: string;
  title: string;
  content: string;
}

export interface NotebookChunk {
  sourceId: string;
  title: string;
  index: number;
  text: string;
}

export interface PodcastLine {
  speaker: "مذيع" | "د. سارة";
  text: string;
}

export const NOTEBOOK_ASK_CHUNK_CHARS = 9_000;
export const NOTEBOOK_ASK_MAX_CHUNKS = 8;
export const NOTEBOOK_TOOL_CONTEXT_CHARS = 12_000;
export const PODCAST_SCRIPT_TARGET_CHARS = 1_200;
export const PODCAST_SCRIPT_MAX_CHARS = 1_500;
export const PODCAST_MAX_LINES = 10;
export const PODCAST_LINE_MAX_CHARS = 150;
export const PODCAST_SPEAKER_PREFIX_MAX_CHARS = 16;
export const PODCAST_TTS_MAX_CHARS = PODCAST_SCRIPT_MAX_CHARS + PODCAST_MAX_LINES * PODCAST_SPEAKER_PREFIX_MAX_CHARS;

export interface NotebookCostEstimate {
  action: NotebookAction;
  sourceChars: number;
  aiCredits: number;
  ttsCredits: number;
  totalCredits: number;
  estimatedScriptChars: number;
  maxScriptChars: number;
  truncated: boolean;
}

function actionCreditAction(action: NotebookAction): string {
  if (action === "summary") return "summarize";
  if (action === "flashcards") return "flashcards";
  if (action === "quiz") return "quiz";
  if (action === "podcast") return "summarize";
  return "chat";
}

/**
 * تقدير server-authoritative قبل تنفيذ الأداة. البودكاست له سقف سكريبت واضح
 * حتى نعرف أقصى تكلفة صوت قبل بدء أي نداء مدفوع.
 */
export function estimateNotebookOperation(
  action: NotebookAction,
  sources: Array<Pick<NotebookSource, "content">>,
): NotebookCostEstimate {
  const sourceChars = sources.reduce((sum, source) => sum + (source.content?.length ?? 0), 0);
  const aiCredits = getCreditCost(actionCreditAction(action));
  const isPodcast = action === "podcast";
  const ttsCredits = isPodcast ? ttsCreditCost(PODCAST_TTS_MAX_CHARS) : 0;
  return {
    action,
    sourceChars,
    aiCredits,
    ttsCredits,
    totalCredits: aiCredits + ttsCredits,
    estimatedScriptChars: isPodcast ? PODCAST_SCRIPT_TARGET_CHARS : 0,
    maxScriptChars: isPodcast ? PODCAST_SCRIPT_MAX_CHARS : 0,
    truncated: sourceChars > NOTEBOOK_TOOL_CONTEXT_CHARS,
  };
}

function splitSource(source: NotebookSource): NotebookChunk[] {
  const chunks: NotebookChunk[] = [];
  const content = source.content ?? "";
  for (let offset = 0; offset < content.length; offset += NOTEBOOK_ASK_CHUNK_CHARS) {
    chunks.push({
      sourceId: source.id,
      title: source.title,
      index: chunks.length + 1,
      text: content.slice(offset, offset + NOTEBOOK_ASK_CHUNK_CHARS),
    });
  }
  return chunks;
}

/**
 * توزيع الشرائح دوريًا بين المصادر: أول شريحة من كل ملف تدخل قبل شريحة ثانية
 * من أول ملف. ده يمنع ملفًا واحدًا كبيرًا من استهلاك كل السقف وإخفاء الباقي.
 */
export function chunkNotebookSources(sources: NotebookSource[]): {
  chunks: NotebookChunk[];
  truncatedSources: number;
  totalChars: number;
} {
  const perSource = sources.map((source) => ({ source, chunks: splitSource(source) }));
  const chunks: NotebookChunk[] = [];
  let round = 0;
  while (chunks.length < NOTEBOOK_ASK_MAX_CHUNKS) {
    let added = false;
    for (const item of perSource) {
      const chunk = item.chunks[round];
      if (!chunk) continue;
      chunks.push(chunk);
      added = true;
      if (chunks.length >= NOTEBOOK_ASK_MAX_CHUNKS) break;
    }
    if (!added) break;
    round += 1;
  }
  const truncatedSources = perSource.filter(
    ({ chunks: sourceChunks }) => sourceChunks.length > 0 && sourceChunks.some((chunk) => !chunks.includes(chunk)),
  ).length;
  return {
    chunks,
    truncatedSources,
    totalChars: sources.reduce((sum, source) => sum + (source.content?.length ?? 0), 0),
  };
}

/** سياق متساوي بين المصادر مع إبلاغ صريح بأي جزء مقتطع. */
export function buildNotebookContext(
  sources: NotebookSource[],
  maxChars = NOTEBOOK_TOOL_CONTEXT_CHARS,
): { text: string; truncated: boolean; truncatedTitles: string[] } {
  const sections: string[] = [];
  const truncatedTitles: string[] = [];
  let used = 0;
  const share = Math.max(1, Math.floor(maxChars / Math.max(1, sources.length)));
  for (const source of sources) {
    const remaining = Math.max(0, maxChars - used);
    if (remaining <= 0) {
      if (source.content) truncatedTitles.push(source.title);
      continue;
    }
    const content = source.content ?? "";
    const take = Math.min(content.length, share, remaining);
    const text = content.slice(0, take);
    if (text.trim()) sections.push(`### ${source.title}\n${text}`);
    used += take;
    if (take < content.length) truncatedTitles.push(source.title);
  }
  return {
    text: sections.join("\n\n"),
    truncated: truncatedTitles.length > 0,
    truncatedTitles: [...new Set(truncatedTitles)],
  };
}

function normalizeSpeaker(value: unknown): PodcastLine["speaker"] {
  return typeof value === "string" && value.includes("سارة") ? "د. سارة" : "مذيع";
}

/** تحليل robust لسكريبت حوار JSON أو سطور، مع سقف يضمن معرفة تكلفة TTS. */
export function parsePodcastScript(raw: string): PodcastLine[] {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const lines: PodcastLine[] = [];
  const pushLine = (speaker: unknown, text: unknown) => {
    if (typeof text !== "string") return;
    const clean = text.trim().slice(0, PODCAST_LINE_MAX_CHARS);
    if (clean.length < 5) return;
    lines.push({ speaker: normalizeSpeaker(speaker), text: clean });
  };

  const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    try {
      const parsed: unknown = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item !== "object" || item === null) continue;
          const row = item as { speaker?: unknown; text?: unknown };
          pushLine(row.speaker, row.text);
        }
      }
    } catch {
      // نكمّل بال fallback النصي below.
    }
  }

  if (lines.length === 0) {
    for (const line of cleaned.split("\n")) {
      const match = line.match(/^\s*(?:[-*•]\s*)?(مذيع|د\.?\s*سارة|سارة)\s*[:：]\s*(.+)$/);
      if (match) pushLine(match[1], match[2]);
    }
  }

  if (lines.length < 4) {
    lines.length = 0;
    const fallback = cleaned
      .replace(/\[[\s\S]*\]/, "")
      .split(/\n{2,}|(?<=[.!?؟])\s+/)
      .map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
      .filter((part) => part.length >= 10);
    for (const part of fallback) {
      for (let offset = 0; offset < part.length && lines.length < PODCAST_MAX_LINES; offset += PODCAST_LINE_MAX_CHARS) {
        pushLine(lines.length % 2 === 0 ? "مذيع" : "د. سارة", part.slice(offset, offset + PODCAST_LINE_MAX_CHARS));
      }
    }
  }

  const result = lines.slice(0, PODCAST_MAX_LINES);
  if (result.length < 4) throw new Error("PODCAST_SCRIPT_INCOMPLETE");
  return result;
}

export function podcastTtsChars(lines: PodcastLine[]): number {
  return lines.reduce((sum, line) => sum + `${line.speaker}: ${line.text}`.length, 0);
}

export function podcastScriptInstructions(dialect: NotebookDialect, customPrompt = ""): string {
  const language =
    dialect === "eg"
      ? "بالعامية المصرية الطبيعية، بجمل منطوقة وقصيرة، من غير تحول للفصحى إلا للمصطلح الضروري"
      : "بالعربية الفصحى المبسطة الواضحة";
  return `أنت مذيع بودكاست تعليمي. اكتب حوارًا قصيرًا بين «مذيع» و«د. سارة» ${language}:\n` +
    `- من 8 إلى 10 خطوط، كل خط 150 حرفًا كحد أقصى، وإجمالي السكريبت لا يزيد عن 1500 حرف.\n` +
    `- لخّص المصادر فقط، اشرح الفكرة الأساسية بأمثلة بسيطة، واذكر اسم المصدر عند الحاجة.\n` +
    `- ردّ بمصفوفة JSON فقط: [{"speaker":"مذيع","text":"..."},{"speaker":"د. سارة","text":"..."}] من غير أي نص تاني.${customPrompt ? `\n- تعليمات إضافية من الطالب: ${customPrompt.slice(0, 500)}` : ""}`;
}
