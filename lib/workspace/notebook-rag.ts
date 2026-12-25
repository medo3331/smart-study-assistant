import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeArabic } from "@/lib/ai/lecture-chat-context";
import { embedTexts, embeddingsEnabled } from "@/lib/ai/ingest/embeddings";
import { extractRetrievalTerms, searchAcademicContent } from "@/lib/ai/ingest/retrieval";
import type { NotebookCitation, NotebookHistoryMessage, NotebookSource } from "./notebook-core";

export interface IndexedChunk {
  sourceId: string;
  title: string;
  chunkIndex: number;
  text: string;
  normalized: string;
  page?: string | null;
  via?: "keyword" | "semantic";
}

export interface RetrievedNotebookPassage {
  index: number; // 1-based [1]..[N]
  sourceId: string;
  title: string;
  chunkIndex: number;
  page?: string | null;
  text: string;
  snippet: string;
  score: number;
  via: "keyword" | "semantic" | "overview";
}

export interface NotebookRagResult {
  passages: RetrievedNotebookPassage[];
  citations: NotebookCitation[];
  contextText: string;
  retrievalMode: "semantic" | "hybrid" | "keyword" | "overview";
  totalChunksScanned: number;
  truncated: boolean;
}

/** حجم الشريحة للاسترجاع الدقيق مع تداخل حتى لا تُقطع جملة على الحد. */
export const RAG_CHUNK_CHARS = 1_400;
export const RAG_CHUNK_OVERLAP = 220;
export const RAG_MAX_TOTAL_CHUNKS = 600;
export const RAG_DEFAULT_TOP_K = 8;
export const RAG_MAX_CONTEXT_CHARS = 18_000;
/** سقف المرشحين الذين يُرسَلون للـ embeddings re-rank حمايةً للتكلفة. */
const MAX_SEMANTIC_RERANK_CANDIDATES = 24;

function makeSnippet(text: string, maxChars = 300): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars).trim()}…`;
}

/** تقطيع المصادر إلى شرائح متداخلة مع احترام نهايات الفقرات/الأسطر قدر الإمكان. */
export function splitSourcesIntoRagChunks(
  sources: NotebookSource[],
  chunkChars = RAG_CHUNK_CHARS,
  overlap = RAG_CHUNK_OVERLAP,
  maxTotalChunks = RAG_MAX_TOTAL_CHUNKS,
): IndexedChunk[] {
  const chunks: IndexedChunk[] = [];
  const step = Math.max(200, chunkChars - overlap);

  for (const source of sources) {
    const raw = (source.content ?? "").replace(/\x00/g, "").trim();
    if (!raw) continue;
    let offset = 0;
    let localIndex = 1;
    while (offset < raw.length && chunks.length < maxTotalChunks) {
      let end = Math.min(raw.length, offset + chunkChars);
      if (end < raw.length) {
        // نحاول التوقف عند فاصل فقرة أو سطر قريب من النهاية بدل قطع وسط جملة.
        const slice = raw.slice(offset, end);
        const breakIdx = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf("\n"), slice.lastIndexOf(". "));
        if (breakIdx > Math.floor(chunkChars * 0.65)) {
          end = offset + breakIdx + 1;
        }
      }
      const text = raw.slice(offset, end).trim();
      if (text.length >= 25 || localIndex === 1) {
        chunks.push({
          sourceId: source.id,
          title: source.title,
          chunkIndex: localIndex,
          text,
          normalized: normalizeArabic(text),
        });
        localIndex += 1;
      }
      if (end >= raw.length) break;
      const nextOffset = Math.max(offset + 1, end - overlap);
      offset = nextOffset < end ? nextOffset : Math.min(raw.length, offset + step);
    }
  }
  return chunks;
}

/** حساب BM25 مبسّط + مكافأة تطابق العبارة والعنوان باللغة العربية المطبّعة. */
export function scoreChunkBm25(
  chunk: IndexedChunk,
  terms: string[],
  normalizedQuery: string,
  avgDocLen: number,
  docFreq: Map<string, number>,
  totalDocs: number,
): number {
  if (terms.length === 0) return 0;
  const k1 = 1.4;
  const b = 0.7;
  const docLen = Math.max(1, chunk.normalized.length);
  const titleNorm = normalizeArabic(chunk.title);

  let score = 0;
  let covered = 0;
  for (const term of terms) {
    if (!term) continue;
    let tf = 0;
    let pos = chunk.normalized.indexOf(term);
    while (pos >= 0 && tf < 20) {
      tf += 1;
      pos = chunk.normalized.indexOf(term, pos + term.length);
    }
    const inTitle = titleNorm.includes(term);
    if (tf > 0) {
      covered += 1;
      const df = docFreq.get(term) ?? 1;
      const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
      const denom = tf + k1 * (1 - b + b * (docLen / Math.max(1, avgDocLen)));
      score += idf * ((tf * (k1 + 1)) / denom);
    }
    if (inTitle) {
      score += 0.6;
      if (tf === 0) covered += 0.35;
    }
  }

  // مكافأة قوية لتغطية عدة كلمات مختلفة من السؤال في نفس الفقرة.
  score *= 1 + (covered / Math.max(1, terms.length)) * 0.85;

  // مكافأة تطابق العبارة الدقيقة.
  if (normalizedQuery.length >= 6 && chunk.normalized.includes(normalizedQuery)) {
    score += 2.2;
  }

  return score;
}

/** تشابه جيب التمام (Cosine similarity) بين متجهين. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/** بناء استعلام بحث أغنى من السؤال الحالي + لمحة من آخر سؤال عند أسئلة المتابعة. */
function buildRetrievalQuery(question: string, history: NotebookHistoryMessage[]): string {
  const cleanQ = question.trim();
  const isFollowUp =
    cleanQ.length < 48 ||
    /^(وضح|اشرح|فصل|كمل|ايه|ليه|طب|مثال|تاني|أكتر|اكتر|دي|ده|ها|عنها|عنه)/.test(cleanQ);
  if (!isFollowUp || history.length === 0) return cleanQ;
  const lastUser = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
  return lastUser ? `${lastUser.slice(0, 220)} ${cleanQ}` : cleanQ;
}

/** اختيار شرائح ممثلة بشكل متوازن عند الأسئلة العامة (مثل «لخص» أو «ايه الفكرة العامة»). */
function pickOverviewChunks(chunks: IndexedChunk[], topK: number): IndexedChunk[] {
  if (chunks.length <= topK) return chunks;
  const picked: IndexedChunk[] = [];
  const stride = (chunks.length - 1) / Math.max(1, topK - 1);
  const used = new Set<number>();
  for (let i = 0; i < topK; i += 1) {
    const idx = Math.min(chunks.length - 1, Math.round(i * stride));
    if (!used.has(idx)) {
      used.add(idx);
      picked.push(chunks[idx]);
    }
  }
  return picked;
}

/**
 * استرجاع هجين (BM25 محلي + بحث دلالي/knowledge_base اختياري) على مصادر الدفتر:
 * يضمن وصول الموديل للفقرات الحقيقية حتى لو كانت في صفحة 50 من ملف ضخم.
 */
export function rankRagChunksLocally(
  chunks: IndexedChunk[],
  query: string,
  topK = RAG_DEFAULT_TOP_K,
): { ranked: Array<{ chunk: IndexedChunk; score: number }>; isOverview: boolean } {
  if (chunks.length === 0) return { ranked: [], isOverview: false };
  const terms = extractRetrievalTerms(query);
  const normalizedQuery = normalizeArabic(query).trim();
  if (terms.length === 0) {
    return {
      ranked: pickOverviewChunks(chunks, topK).map((chunk) => ({ chunk, score: 0.5 })),
      isOverview: true,
    };
  }

  const totalDocs = chunks.length;
  const avgDocLen = chunks.reduce((sum, c) => sum + c.normalized.length, 0) / Math.max(1, totalDocs);
  const docFreq = new Map<string, number>();
  for (const term of terms) {
    let count = 0;
    for (const chunk of chunks) {
      if (chunk.normalized.includes(term)) count += 1;
    }
    if (count > 0) docFreq.set(term, count);
  }

  const scored = chunks
    .map((chunk) => ({
      chunk,
      score: scoreChunkBm25(chunk, terms, normalizedQuery, avgDocLen, docFreq, totalDocs),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      ranked: pickOverviewChunks(chunks, topK).map((chunk) => ({ chunk, score: 0.2 })),
      isOverview: true,
    };
  }

  return { ranked: scored, isOverview: false };
}

function finalizeRagResult(
  selected: Array<{ chunk: IndexedChunk; score: number; via: "keyword" | "semantic" | "overview" }>,
  totalChunksScanned: number,
  retrievalMode: NotebookRagResult["retrievalMode"],
  maxContextChars: number,
): NotebookRagResult {
  const passages: RetrievedNotebookPassage[] = [];
  const citations: NotebookCitation[] = [];
  const sections: string[] = [];
  let usedChars = 0;
  let truncated = false;

  for (const item of selected) {
    const remaining = maxContextChars - usedChars;
    if (remaining < 120) {
      truncated = true;
      break;
    }
    const text = item.chunk.text.slice(0, remaining);
    if (text.length < item.chunk.text.length) truncated = true;
    const index = passages.length + 1;
    //首选使用 documentId المطابق للصفحة، وإلا نستخدم chunkIndex
    const pageLabel = item.chunk.page
      ? ` · ص/وحدة ${item.chunk.page}`
      : item.chunk.chunkIndex !== undefined
        ? ` · مقطع ${item.chunk.chunkIndex}`
        : "";
    passages.push({
      index,
      sourceId: item.chunk.sourceId,
      title: item.chunk.title,
      chunkIndex: item.chunk.chunkIndex,
      page: item.chunk.page ?? null,
      text,
      snippet: makeSnippet(text),
      score: item.score,
      via: item.via,
    });
    citations.push({
      index,
      sourceId: item.chunk.sourceId,
      title: item.chunk.title,
      snippet: makeSnippet(text),
      chunkIndex: item.chunk.chunkIndex,
      page: item.chunk.page ?? null,
    });
    sections.push(`[${index}] ### ${item.chunk.title}${pageLabel}\n${text}`);
    usedChars += text.length;
  }

  return {
    passages,
    citations,
    contextText: sections.join("\n\n"),
    retrievalMode,
    totalChunksScanned,
    truncated,
  };
}

/**
 * الدالة الرئيسية لاسترجاع السياق الذكي داخل الدفتر:
 *  1) تقطيع متداخل لكل مصادر الدفتر المختارة (لا يقص الصفحات المتأخرة!).
 *  2) ترتيب BM25 + تطبيع عربي محلي سريع.
 *  3) دمج نتائج `knowledge_base` (`searchAcademicContent`) عندما تتطابق مع مصادر الدفتر.
 *  4) إعادة ترتيب دلالي (Vector Embeddings) عبر OpenRouter عند تفعيل `MAGICLY_EMBEDDINGS=1`.
 */
export async function retrieveNotebookContext(input: {
  supabase: SupabaseClient;
  userId: string;
  question: string;
  sources: NotebookSource[];
  history?: NotebookHistoryMessage[];
  topK?: number;
  maxContextChars?: number;
}): Promise<NotebookRagResult> {
  const {
    supabase,
    userId,
    question,
    sources,
    history = [],
    topK = RAG_DEFAULT_TOP_K,
    maxContextChars = RAG_MAX_CONTEXT_CHARS,
  } = input;

  const query = buildRetrievalQuery(question, history);
  const chunks = splitSourcesIntoRagChunks(sources);
  const totalChunksScanned = chunks.length;

  // 1) البحث المحلي BM25 على كامل المصادر (صفر تكلفة، يعمل حتى مع النصوص واليوتيوب والويب).
  const { ranked, isOverview } = rankRagChunksLocally(chunks, query, topK);

  // 2) دمج نتائج knowledge_base المفهرسة (تشمل pgvector semantic إذا كان مفعّلًا).
  //    نربط أولًا بـ documentId (أدق) ثم باسم الملف كبديل للمصادر القديمة.
  const sourceByDocumentId = new Map<string, NotebookSource>();
  const sourceByNormalizedTitle = new Map<string, NotebookSource>();
  for (const s of sources) {
    if (s.documentId) sourceByDocumentId.set(s.documentId, s);
    sourceByNormalizedTitle.set(normalizeArabic(s.title).trim(), s);
  }
  const kbItems: Array<{ chunk: IndexedChunk; score: number; via: "keyword" | "semantic" }> = [];
  let hasSemantic = false;
  try {
    const kbHits = await searchAcademicContent(supabase, userId, query, {
      limit: Math.max(6, topK),
      snippetChars: RAG_CHUNK_CHARS,
      semantic: true,
    });
    for (const hit of kbHits) {
      const matchedSource =
        (hit.documentId ? sourceByDocumentId.get(hit.documentId) : undefined) ??
        sourceByNormalizedTitle.get(normalizeArabic(hit.sourceName).trim());
      if (!matchedSource) continue;
      if (hit.via === "semantic") hasSemantic = true;
      kbItems.push({
        chunk: {
          sourceId: matchedSource.id,
          title: matchedSource.title,
          chunkIndex: hit.unitIndex ?? 1,
          text: hit.snippet,
          normalized: normalizeArabic(hit.snippet),
          page: hit.sourcePage,
          via: hit.via,
        },
        score: hit.score,
        via: hit.via,
      });
    }
  } catch {
    // fail-open — الاسترجاع المحلي يكفي لخدمة الطالب.
  }

  // 3) إعادة ترتيب دلالي اختياري بالـ Embeddings على أفضل المرشحين عند تفعيل MAGICLY_EMBEDDINGS=1.
  let candidates = ranked.slice(0, MAX_SEMANTIC_RERANK_CANDIDATES).map((r) => ({
    chunk: r.chunk,
    score: r.score,
    via: (isOverview ? "overview" : "keyword") as "keyword" | "semantic" | "overview",
  }));
  const maxBm25 = candidates[0]?.score || 1;
  candidates = candidates.map((c) => ({ ...c, score: c.score / Math.max(0.001, maxBm25) }));

  if (!isOverview && embeddingsEnabled() && candidates.length > 1) {
    try {
      const embedded = await embedTexts([query, ...candidates.map((c) => c.chunk.text)]);
      if (embedded && embedded.vectors.length === candidates.length + 1) {
        hasSemantic = true;
        const queryVec = embedded.vectors[0];
        candidates = candidates
          .map((item, idx) => {
            const sim = Math.max(0, cosineSimilarity(queryVec, embedded.vectors[idx + 1]));
            // دمج موزون: 60% تشابه دلالي + 40% BM25 كلمي.
            return {
              ...item,
              score: sim * 0.6 + item.score * 0.4,
              via: "semantic" as const,
            };
          })
          .sort((a, b) => b.score - a.score);
      }
    } catch {
      // fail-open — نحتفظ بترتيب BM25.
    }
  }

  // 4) دمج نتائج knowledge_base مع المرشحين المحليين ومنع التكرار.
  const merged = [...kbItems, ...candidates].sort((a, b) => b.score - a.score);
  const seenKeys = new Set<string>();
  const finalSelected: Array<{ chunk: IndexedChunk; score: number; via: "keyword" | "semantic" | "overview" }> = [];
  for (const item of merged) {
    const key = `${item.chunk.sourceId}:${item.chunk.normalized.slice(0, 110)}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    finalSelected.push(item);
    if (finalSelected.length >= topK) break;
  }

  // لو فيه نتائج من أكتر من مسار
  const hasKeyword = finalSelected.some((i) => i.via === "keyword");
  const mode: NotebookRagResult["retrievalMode"] = isOverview && kbItems.length === 0
    ? "overview"
    : hasSemantic && hasKeyword
      ? "hybrid"
      : hasSemantic
        ? "semantic"
        : "keyword";

  return finalizeRagResult(finalSelected, totalChunksScanned, mode, maxContextChars);
}
