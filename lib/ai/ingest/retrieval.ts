/* ==========================================================================
   🔎 Unified Academic Retrieval — استرجاع أكاديمي موحّد (hybrid)
   ==========================================================================
   خدمة استرجاع واحدة تخدم كل الميزات (شات، امتحانات، ملاحظات، تلخيص…):

     1) بحث كلمي مُرتَّب (keyword + ranking في JS — كان بدون ترتيب قبلها)
     2) بحث دلالي اختياري (match_knowledge — فقط لو الصفوف مضمّرة)
     3) فلاتر ميتاداتا: مستند/مادة/مصدر + نطاق (document|subject|all)
     4) استشهادات: source_name + source_page (صفحة/شريحة/فقرة) + source_id

   ⚠️ **الأمن**: `userId` إلزامي ويُفرَض في كل استعلام — المستدعي يمرّره من
   الجلسة المُتحقق منها، ولا يُقبل من العميل أبدًا. أي فشل DB ⇒ نتائج فارغة
   (fail-open كما في بقية الاسترجاع) — لا يكسر الشات أبدًا.
   ========================================================================== */

import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizeArabic } from "../lecture-chat-context";
import { embeddingsEnabled, embedTexts } from "./embeddings";

export type RetrievalScope = "all" | "document" | "subject";

export type RetrievalHit = {
  /** معرف صف knowledge_base (للاستشهاد الدقيق). */
  id: string;
  /** معرف المستند الأصلي (documents.id). */
  documentId: string | null;
  sourceName: string;
  /** مرجع الوحدة: رقم صفحة / شريحة / فقرة (نص كما خُزّن). */
  sourcePage: string | null;
  unitIndex: number | null;
  subject: string | null;
  snippet: string;
  /** درجة الملاءمة 0..1 (keyword) أو similarity (semantic). */
  score: number;
  /** المسار الذي جاب النتيجة — للتشخيص. */
  via: "keyword" | "semantic";
};

export type RetrievalOptions = {
  scope?: RetrievalScope;
  /** scope='document': حدّ المستند بالـ id. */
  documentId?: string;
  /** فلتر مادة بالنص (عمود subject في knowledge_base). */
  subject?: string;
  limit?: number;
  /** أقصى حروف للمقتطف. */
  snippetChars?: number;
  /** جرّب البحث الدلالي لو مُهيّأ (default: true لو MAGICLY_EMBEDDINGS=1). */
  semantic?: boolean;
};

/** أقصى صفوف مرشحة نجيبها قبل الترتيب في JS. */
const MAX_CANDIDATES = 200;
const MIN_TERM_CHARS = 3;

const AR_STOPWORDS = new Set([
  "في", "من", "على", "عن", "الى", "عند", "مع", "هذا", "هذه", "اللي", "ايه",
  "ازاي", "ليه", "فين", "عايز", "اريد", "ممكن", "لازم", "كل", "او", "هل",
  "بس", "بعد", "قبل", "لو", "يكون", "شوف", "كمان", "عشان", "دلوقتي",
  "اشرح", "اشرحلي", "وضح", "لخص", "هات", "دول", "عندي", "اتقال", "قال",
  "the", "and", "for", "you", "what", "how", "why", "this", "that", "with",
  "please", "explain", "about", "can", "could", "would", "was", "are",
]);

/** كلمات بحث صافية معتّمة — نفس أسلوب student-retrieval لكن بالتطبيع العربي. */
export function extractRetrievalTerms(query: string): string[] {
  const words = normalizeArabic(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= MIN_TERM_CHARS && !AR_STOPWORDS.has(w));
  return [...new Set(words)].slice(0, 8);
}

/** تهريب محارف PostgREST في صيغة or(ilike) — نفس قواعد student-retrieval. */
function escapeIlikeTerm(term: string): string {
  return term.replace(/[%,_()*"\\]/g, "").trim();
}

/** مقتطف حول أول تطابق — مبسّط عن excerptAroundTerms للاستخدام الداخلي. */
function excerpt(content: string, terms: string[], maxChars: number): string {
  if (!content) return "";
  const flat = content.replace(/\s+/g, " ");
  const lower = normalizeArabic(flat);
  let first = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (first === -1 || idx < first)) first = idx;
  }
  if (first < 0) return flat.slice(0, maxChars);
  const start = Math.max(0, first - Math.floor(maxChars / 3));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + maxChars)}`;
}

/**
 * ترتيب المرشحين: عدد الكلمات المختلفة الموجودة (coverage) + التكرار +
 * مكافأة العنوان. يرجّع فقط الصفوف التي فيها ≥1 كلمة (relevance حقيقية).
 */
export function rankCandidates(
  rows: Array<Record<string, unknown>>,
  terms: string[],
): Array<{ row: Record<string, unknown>; score: number }> {
  const scored: Array<{ row: Record<string, unknown>; score: number }> = [];
  for (const row of rows) {
    const content = normalizeArabic(String(row.content ?? ""));
    const title = normalizeArabic(String(row.source_name ?? ""));
    if (!content) continue;
    let coverage = 0;
    let frequency = 0;
    for (const term of terms) {
      let idx = content.indexOf(term);
      if (idx >= 0) {
        coverage++;
        let count = 0;
        while (idx >= 0 && count < 10) {
          count++;
          idx = content.indexOf(term, idx + term.length);
        }
        frequency += count;
      }
      if (title.includes(term)) coverage += 0.5;
    }
    if (coverage <= 0) continue;
    // coverage يسيطر (الجملة اللي فيها كل الكلمات أقوى)، التكرار يفصّل.
    scored.push({ row, score: coverage * 2 + Math.min(frequency, 12) * 0.25 });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/** تطبيع الدرجة إلى 0..1 بالنسبة لأعلى درجة. */
function normalizeScores(
  scored: Array<{ row: Record<string, unknown>; score: number }>,
): Array<{ row: Record<string, unknown>; score: number }> {
  const max = scored[0]?.score ?? 1;
  if (max <= 0) return scored;
  return scored.map((s) => ({ ...s, score: s.score / max }));
}

/* ─────────────────────────── الاسترجاع الكلمي ─────────────────────────── */

async function keywordSearch(
  supabase: SupabaseClient,
  userId: string,
  terms: string[],
  options: RetrievalOptions,
): Promise<RetrievalHit[]> {
  const ilikeTerms = terms.map(escapeIlikeTerm).filter((t) => t.length >= 2);
  if (ilikeTerms.length === 0) return [];

  const conditions = ilikeTerms.flatMap((t) => [`content.ilike.%${t}%`, `source_name.ilike.%${t}%`]);
  let query = supabase
    .from("knowledge_base")
    .select("id, source_id, source_name, source_page, chunk_index, subject, content")
    .eq("user_id", userId)
    .or(conditions.join(","))
    .limit(MAX_CANDIDATES);

  if (options.scope === "document" && options.documentId) {
    query = query.eq("source_id", options.documentId);
  }
  if (options.subject) {
    query = query.eq("subject", options.subject);
  }

  const { data, error } = await query;
  if (error) return [];

  const ranked = normalizeScores(rankCandidates((data ?? []) as Array<Record<string, unknown>>, terms));
  const snippetChars = options.snippetChars ?? 400;

  return ranked.map(({ row, score }) => ({
    id: String(row.id),
    documentId: row.source_id ? String(row.source_id) : null,
    sourceName: String(row.source_name ?? "مستند"),
    sourcePage: row.source_page != null ? String(row.source_page) : null,
    unitIndex: typeof row.chunk_index === "number" ? row.chunk_index : null,
    subject: row.subject ? String(row.subject) : null,
    snippet: excerpt(String(row.content ?? ""), terms, snippetChars),
    score,
    via: "keyword" as const,
  }));
}

/* ─────────────────────────── الاسترجاع الدلالي ─────────────────────────── */

async function semanticSearch(
  supabase: SupabaseClient,
  userId: string,
  query: string,
  options: RetrievalOptions,
): Promise<RetrievalHit[]> {
  if (!embeddingsEnabled()) return [];
  const embedded = await embedTexts([query]);
  if (!embedded) return [];

  const { data, error } = await supabase.rpc("match_knowledge", {
    query_embedding: embedded.vectors[0],
    match_count: options.limit ?? 8,
    filter_subject: options.subject ?? null,
    filter_user_id: userId,
    filter_source_id: options.scope === "document" ? options.documentId ?? null : null,
  });
  if (error || !Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    documentId: row.source_id ? String(row.source_id) : null,
    sourceName: String(row.source_name ?? "مستند"),
    sourcePage: row.source_page != null ? String(row.source_page) : null,
    unitIndex: null,
    subject: row.subject ? String(row.subject) : null,
    snippet: String(row.content ?? "").slice(0, options.snippetChars ?? 400),
    score: typeof row.similarity === "number" ? row.similarity : 0,
    via: "semantic" as const,
  }));
}

/* ─────────────────────────── الدخول الموحّد ─────────────────────────── */

/**
 * استرجاع هجين موحّد: كلمي مُرتَّب دائمًا + دلالي اختياري (دمج بإزالة
 * التكرار على معرف الصف، وأعلى درجة تفوز). الفشل ⇒ [] (fail-open).
 */
export async function searchAcademicContent(
  supabase: SupabaseClient,
  userId: string,
  query: string,
  options: RetrievalOptions = {},
): Promise<RetrievalHit[]> {
  if (!userId || !query.trim()) return [];
  const terms = extractRetrievalTerms(query);
  const limit = options.limit ?? 8;

  const wantSemantic = options.semantic !== false;
  const [keywordResult, semanticResult] = await Promise.allSettled([
    keywordSearch(supabase, userId, terms.length > 0 ? terms : [normalizeArabic(query).slice(0, 20)], options),
    wantSemantic ? semanticSearch(supabase, userId, query, options) : Promise.resolve([] as RetrievalHit[]),
  ]);

  const keyword = keywordResult.status === "fulfilled" ? keywordResult.value : [];
  const semantic = semanticResult.status === "fulfilled" ? semanticResult.value : [];

  // دمج: أعلى درجة لكل صف، والكلمي أولوية التعادل (أرخص ومحدود بالمصدر).
  const byId = new Map<string, RetrievalHit>();
  for (const hit of [...keyword, ...semantic]) {
    const existing = byId.get(hit.id);
    if (!existing || hit.score > existing.score) byId.set(hit.id, hit);
  }

  return [...byId.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/* ─────────────────────────── وحدة واحدة بالضبط ─────────────────────────── */

/**
 * جلب وحدة واحدة بالضبط (صفحة 35 / شريحة 12) — لدعم «اشرح صفحة X».
 * الملكية مفروضة: user_id + source_id معًا.
 */
export async function getDocumentUnit(
  supabase: SupabaseClient,
  userId: string,
  documentId: string,
  pageNumber: number,
): Promise<RetrievalHit | null> {
  if (!userId || !documentId || !Number.isFinite(pageNumber)) return null;
  try {
    const { data, error } = await supabase
      .from("knowledge_base")
      .select("id, source_id, source_name, source_page, chunk_index, subject, content")
      .eq("user_id", userId)
      .eq("source_id", documentId)
      .eq("source_page", String(pageNumber))
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as Record<string, unknown>;
    return {
      id: String(row.id),
      documentId: row.source_id ? String(row.source_id) : null,
      sourceName: String(row.source_name ?? "مستند"),
      sourcePage: row.source_page != null ? String(row.source_page) : null,
      unitIndex: typeof row.chunk_index === "number" ? row.chunk_index : null,
      subject: row.subject ? String(row.subject) : null,
      snippet: String(row.content ?? ""),
      score: 1,
      via: "keyword",
    };
  } catch {
    return null;
  }
}

/* ─────────────────────────── مستند كامل (للتلخيص) ─────────────────────────── */

export type DocumentUnitsPage = {
  page: number;
  text: string;
  /** الصفحة الفارغة (مصوّرة متقرتش) — للتغطية الكاملة. */
  empty: boolean;
};

/**
 * وحدات مستند كامل بالترتيب — أساس التلخيص الهرمي مع تحقق التغطية.
 * صُمّمت للبثّ على دفعات (لا تحميل كامل في سياق واحد — قرار المالك §7G).
 */
export async function getDocumentUnits(
  supabase: SupabaseClient,
  userId: string,
  documentId: string,
): Promise<DocumentUnitsPage[]> {
  if (!userId || !documentId) return [];
  try {
    const { data, error } = await supabase
      .from("documents")
      .select("page_count, unread_pages")
      .eq("user_id", userId)
      .eq("id", documentId)
      .maybeSingle();
    if (error || !data) return [];
    const meta = data as { page_count: number; unread_pages: number[] | null };
    const unread = new Set(meta.unread_pages ?? []);

    const { data: units, error: unitsError } = await supabase
      .from("knowledge_base")
      .select("source_page, content")
      .eq("user_id", userId)
      .eq("source_id", documentId)
      .order("chunk_index", { ascending: true });
    if (unitsError) return [];

    const byPage = new Map<number, string>();
    for (const u of (units ?? []) as Array<{ source_page: unknown; content: unknown }>) {
      const page = Number(u.source_page);
      if (!Number.isFinite(page)) continue;
      byPage.set(page, `${byPage.get(page) ?? ""}${byPage.get(page) ? "\n" : ""}${String(u.content ?? "")}`);
    }

    const result: DocumentUnitsPage[] = [];
    for (let p = 1; p <= (meta.page_count ?? 0); p++) {
      result.push({ page: p, text: byPage.get(p) ?? "", empty: unread.has(p) || !byPage.has(p) });
    }
    return result;
  } catch {
    return [];
  }
}
