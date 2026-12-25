import { getCreditCost, ttsCreditCost } from "@/lib/ai/credit-pricing";

export const NOTEBOOK_ACTIONS = [
  "ask",
  "summary",
  "flashcards",
  "quiz",
  "study_guide",
  "faq",
  "timeline",
  "mindmap",
  "board",
  "prompt",
  "extract",
  "analyze",
  "question",
  "podcast",
] as const;

export type NotebookAction = (typeof NOTEBOOK_ACTIONS)[number];
export type NotebookDialect = "ar" | "eg";
export type PodcastLength = "short" | "medium";

export interface NotebookSource {
  id: string;
  title: string;
  content: string;
  /** معرّف المستند المقابل في جدول documents (لربط صفحات knowledge_base مباشرةً). */
  documentId?: string | null;
}

export interface NotebookChunk {
  sourceId: string;
  title: string;
  index: number;
  text: string;
}

export interface NotebookCitation {
  index: number;
  sourceId: string;
  title: string;
  snippet: string;
  chunkIndex?: number;
  /** رقم الصفحة / الشريحة الأصلية في المستند (مثلاً "12" أو "3"). */
  page?: string | null;
}

export interface NotebookHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export type CitationSegment =
  | { type: "text"; value: string }
  | { type: "citation"; index: number };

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

export const PODCAST_LENGTH_CONFIG: Record<
  PodcastLength,
  { label: string; targetChars: number; maxChars: number; maxLines: number; minLines: number; lineMaxChars: number }
> = {
  short: {
    label: "قصير (دقيقة)",
    targetChars: PODCAST_SCRIPT_TARGET_CHARS,
    maxChars: PODCAST_SCRIPT_MAX_CHARS,
    maxLines: PODCAST_MAX_LINES,
    minLines: 4,
    lineMaxChars: PODCAST_LINE_MAX_CHARS,
  },
  medium: {
    label: "مفصّل (٢–٣ دقائق)",
    targetChars: 2_600,
    maxChars: 3_000,
    maxLines: 20,
    minLines: 6,
    lineMaxChars: 170,
  },
};

export function podcastTtsMaxCharsFor(length: PodcastLength = "short"): number {
  const cfg = PODCAST_LENGTH_CONFIG[length];
  return cfg.maxChars + cfg.maxLines * PODCAST_SPEAKER_PREFIX_MAX_CHARS;
}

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
  podcastLength: PodcastLength = "short",
): NotebookCostEstimate {
  const sourceChars = sources.reduce((sum, source) => sum + (source.content?.length ?? 0), 0);
  const aiCredits = getCreditCost(actionCreditAction(action));
  const isPodcast = action === "podcast";
  const cfg = PODCAST_LENGTH_CONFIG[podcastLength];
  const ttsCredits = isPodcast ? ttsCreditCost(podcastTtsMaxCharsFor(podcastLength)) : 0;
  return {
    action,
    sourceChars,
    aiCredits,
    ttsCredits,
    totalCredits: aiCredits + ttsCredits,
    estimatedScriptChars: isPodcast ? cfg.targetChars : 0,
    maxScriptChars: isPodcast ? cfg.maxChars : 0,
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

const CITATION_SNIPPET_CHARS = 280;

function makeSnippet(text: string, maxChars = CITATION_SNIPPET_CHARS): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).trim()}…`;
}

/** بناء سياق مرقّم [1]..[N] مع بطاقات استشهاد مقابلة لكل مصدر. */
export function buildNotebookSourcesWithCitations(
  sources: NotebookSource[],
  maxChars = NOTEBOOK_TOOL_CONTEXT_CHARS,
): { text: string; citations: NotebookCitation[]; truncated: boolean; truncatedTitles: string[] } {
  const sections: string[] = [];
  const citations: NotebookCitation[] = [];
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
    if (text.trim()) {
      const citationIndex = citations.length + 1;
      sections.push(`[${citationIndex}] ### ${source.title}\n${text}`);
      citations.push({
        index: citationIndex,
        sourceId: source.id,
        title: source.title,
        snippet: makeSnippet(text),
      });
    }
    used += take;
    if (take < content.length) truncatedTitles.push(source.title);
  }
  return {
    text: sections.join("\n\n"),
    citations,
    truncated: truncatedTitles.length > 0,
    truncatedTitles: [...new Set(truncatedTitles)],
  };
}

/** إنشاء بطاقات استشهاد مرقّمة للشرائح في حالة الملفات الكبيرة. */
export function buildChunkCitations(chunks: NotebookChunk[]): NotebookCitation[] {
  return chunks.map((chunk, idx) => ({
    index: idx + 1,
    sourceId: chunk.sourceId,
    title: chunk.title,
    snippet: makeSnippet(chunk.text),
    chunkIndex: chunk.index,
  }));
}

/** تنظيف تاريخ المحادثة قبل إرساله للموديل (حد أقصى للرسائل والطول). */
export function normalizeNotebookHistory(
  raw: unknown,
  maxMessages = 8,
  maxCharsPerMessage = 1_200,
): NotebookHistoryMessage[] {
  if (!Array.isArray(raw)) return [];
  const result: NotebookHistoryMessage[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as { role?: unknown; content?: unknown };
    if (rec.role !== "user" && rec.role !== "assistant") continue;
    if (typeof rec.content !== "string") continue;
    const content = rec.content.trim().slice(0, maxCharsPerMessage);
    if (!content) continue;
    result.push({ role: rec.role, content });
  }
  return result.slice(-maxMessages);
}

/** استخراج أرقام الاستشهادات المستخدمة فعلًا في الإجابة [1]..[maxIndex]. */
export function extractUsedCitationIndices(answer: string, maxIndex: number): number[] {
  if (maxIndex < 1 || !answer) return [];
  const seen = new Set<number>();
  const regex = /\[(\d{1,2})\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(answer)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num >= 1 && num <= maxIndex) {
      seen.add(num);
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/** تقطيع نص الإجابة لنص عادي وشارات استشهاد [N] قابلة للضغط. */
export function parseCitationSegments(text: string, maxIndex: number): CitationSegment[] {
  if (!text) return [];
  if (maxIndex < 1) return [{ type: "text", value: text }];
  const segments: CitationSegment[] = [];
  const regex = /\[(\d{1,2})\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (!Number.isFinite(num) || num < 1 || num > maxIndex) continue;
    if (match.index > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    segments.push({ type: "citation", index: num });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }
  return segments;
}

function normalizeSpeaker(value: unknown): PodcastLine["speaker"] {
  return typeof value === "string" && value.includes("سارة") ? "د. سارة" : "مذيع";
}

/** تحليل robust لسكريبت حوار JSON أو سطور، مع سقف يضمن معرفة تكلفة TTS. */
export function parsePodcastScript(raw: string, length: PodcastLength = "short"): PodcastLine[] {
  const cfg = PODCAST_LENGTH_CONFIG[length];
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const lines: PodcastLine[] = [];
  const pushLine = (speaker: unknown, text: unknown) => {
    if (typeof text !== "string") return;
    const clean = text.trim().slice(0, cfg.lineMaxChars);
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
      for (let offset = 0; offset < part.length && lines.length < cfg.maxLines; offset += cfg.lineMaxChars) {
        pushLine(lines.length % 2 === 0 ? "مذيع" : "د. سارة", part.slice(offset, offset + cfg.lineMaxChars));
      }
    }
  }

  const result = lines.slice(0, cfg.maxLines);
  if (result.length < 4) throw new Error("PODCAST_SCRIPT_INCOMPLETE");
  return result;
}

export function podcastTtsChars(lines: PodcastLine[]): number {
  return lines.reduce((sum, line) => sum + `${line.speaker}: ${line.text}`.length, 0);
}

export function podcastScriptInstructions(
  dialect: NotebookDialect,
  customPrompt = "",
  length: PodcastLength = "short",
): string {
  const cfg = PODCAST_LENGTH_CONFIG[length];
  const linesRange = length === "medium" ? "من 14 إلى 20 خطًا" : "من 8 إلى 10 خطوط";
  const language =
    dialect === "eg"
      ? "بالعامية المصرية الطبيعية، بجمل منطوقة وقصيرة، من غير تحول للفصحى إلا للمصطلح الضروري"
      : "بالعربية الفصحى المبسطة الواضحة";
  return `أنت مذيع بودكاست تعليمي. اكتب حوارًا بين «مذيع» و«د. سارة» ${language}:\n` +
    `- ${linesRange}، كل خط ${cfg.lineMaxChars} حرفًا كحد أقصى، وإجمالي السكريبت لا يزيد عن ${cfg.maxChars} حرف.\n` +
    `- لخّص المصادر فقط، اشرح الفكرة الأساسية بأمثلة بسيطة، واذكر اسم المصدر عند الحاجة.\n` +
    `- ردّ بمصفوفة JSON فقط: [{"speaker":"مذيع","text":"..."},{"speaker":"د. سارة","text":"..."}] من غير أي نص تاني.${customPrompt ? `\n- تعليمات إضافية من الطالب: ${customPrompt.slice(0, 500)}` : ""}`;
}
