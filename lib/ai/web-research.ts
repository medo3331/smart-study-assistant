/* ==========================================================================
   Phase 6 — Web Research & Discovery (التحضير المستقل S1-S4).
   يبنى فوق lib/ai/web-search.ts (Tavily) — يستهلك `webSearch` الموجودة
   ولا يعدّلها (الملف مملوك لوكيل الأمن هذه الجولة).

   ما يوفره هذا الملف (كل شيء نقي أو محلي — صفر LLM إضافي، صفر شبكة
   خارج ما تنفذه webSearch نفسها):
     1. rankDomain        — ترتيب موثوقية المصدر (Tier 1/2/3) بقوائم ثابتة.
     2. expandQueries     — توسيع الاستعلام بقوالب ثابتة (أصل + مؤهل حداثة
                            + تنويع) بسقوف basic ≤ 2 / deep ≤ 3.
     3. runWebResearch    — نداءات متوازية فوق webSearch + dedupe بالـ URL
                            + ترتيب بالـ Tier + مقاومة فشل نداء واحد.
     4. buildResearchBlock— كتلة منسقة مرقمة [1]..[n] جاهزة للدخول كـ
                            dataBlock (تُحقن داخل untrustedEnvelope عند
                            الدمج — انظر نقطة الدمج S5 في تقرير Phase 6).
     5. shouldWebSearch   — بوابة بحث ضيقة بنفس فلسفة shouldEscalateToLlm:
                            false افتراضيًا، تفتح على نية صريحة أو
                            (GENERAL_CHAT + حداثة) أو فجوة KB (Phase 5).
     6. مساعدات الكاش     — normalization + مفتاح sha256 + مسح PII + TTL
                            (24h عادي / 1h للحداثة) — نقية بلا شبكة؛
                            سلك الدمج الفعلي مع Supabase يُوصل في S5.

   ملاحظة أمنية: كل محتوى النتائج (عناوين/روابط/مقتطفات) بيانات غير
   موثوقة — عند الدمج تدخل Zone 2 عبر untrustedEnvelope، والتوجيه
   (الاستشهاد الإلزامي والترتيب) يبقى Zone 1 ثابتًا سيرفريًا
   (prompt-architecture.ts — مملوك لوكيل الأمن).
   ========================================================================== */

import { createHash } from "node:crypto";
import { webSearch, type WebSearchOutcome } from "@/lib/ai/web-search";

/* -------------------------------------------------------------------------- */
/* الحدود الثابتة (سقوف التكلفة — سيرفر هو المصدر الوحيد)                      */
/* -------------------------------------------------------------------------- */

export const WEB_RESEARCH_LIMITS = {
  /** أقصى استعلامات لكل عملية بحث عادية. */
  maxQueriesBasic: 2,
  /** أقصى استعلامات لكل بحث عميق (credits: "web-research"). */
  maxQueriesDeep: 3,
  /** أقصى نتائج مدموجة بعد dedupe — فوق كده بنقطع. */
  maxCombinedResults: 10,
  /** أقصى طول للاستعلام الواحد (يوافق MAGIC_ACTION_LIMITS.maxQuery). */
  maxQueryLength: 300,
} as const;

/** سقف عمليات البحث العادية (basic) لكل طالب/يوم — يُطبَّق عند دمج S5. */
export const WEB_RESEARCH_BASIC_DAILY_LIMIT = 20;

/* -------------------------------------------------------------------------- */
/* 1) ترتيب موثوقية المصدر — قوائم نطاقات ثابتة قابلة للاختبار                 */
/* -------------------------------------------------------------------------- */

export type SourceTier = 1 | 2 | 3;

/**
 * Tier 1: أكاديمي/رسمي — أولوية قصوى عند التعارض.
 * Tier 2: تعليمي/مرجعي معروف (الافتراضي لأي نطاق غير مدرج).
 * Tier 3: محتوى من المستخدمين (UGC) — أقل موثوقية، يُذكر لكنه لا يُعتمد وحده.
 */
export const TIER1_DOMAINS = [
  "arxiv.org",
  "ieee.org",
  "nature.com",
  "science.org",
  "springer.com",
  "sciencedirect.com",
  "nih.gov",
  "who.int",
  "nasa.gov",
  "un.org",
  "unesco.org",
  "stackexchange.com", // شبكة Q&A محكّمة المجتمعات — تُعامل رسميًا للعلوم والحساب
] as const;

export const TIER1_SUFFIXES = [".edu", ".gov", ".ac."] as const;

export const TIER2_DOMAINS = [
  "wikipedia.org",
  "britannica.com",
  "khanacademy.org",
  "coursera.org",
  "edx.org",
  "developer.mozilla.org",
  "stackoverflow.com",
  "github.com",
  "w3schools.com",
  "geeksforgeeks.org",
] as const;

export const TIER3_DOMAINS = [
  "reddit.com",
  "quora.com",
  "tiktok.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "youtube.com",
  "medium.com",
] as const;

/** النطاق غير المدرج/غير الصالح = Tier 2 (افتراضي محايد — موثق وثابت). */
export const DEFAULT_SOURCE_TIER: SourceTier = 2;

function hostnameOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return null;
  }
}

function matchesDomain(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

/** ترتيب موثوقية النطاق — نقي، بلا شبكة ولا LLM. */
export function rankDomain(url: string): SourceTier {
  const host = hostnameOf(url);
  if (!host) return DEFAULT_SOURCE_TIER;
  if (TIER3_DOMAINS.some((d) => matchesDomain(host, d))) return 3;
  if (TIER1_DOMAINS.some((d) => matchesDomain(host, d))) return 1;
  if (TIER1_SUFFIXES.some((s) => host.includes(s))) return 1;
  if (TIER2_DOMAINS.some((d) => matchesDomain(host, d))) return 2;
  return DEFAULT_SOURCE_TIER;
}

export function tierLabel(tier: SourceTier): string {
  return `[T${tier}]`;
}

/* -------------------------------------------------------------------------- */
/* 5) بوابة البحث الضيقة — نفس فلسفة shouldEscalateToLlm (understanding.ts)     */
/* -------------------------------------------------------------------------- */

/**
 * ⚠️ نسخ متزامنة يدويًا من app/api/unified-ai/route.ts:871-872 (غير مُصدَّرة
 * هناك). عند دمج S5 يستبدل الراوث استخدامه المباشر لـ webSearch بـ
 * shouldWebSearch + runWebResearch، ويُحذف التكرار لصالح التصديرة من هنا.
 */
export const EXPLICIT_WEB_RE =
  /(ابحث في (النت|الإنترنت|الانترنت|الويب|جوجل)|دور في (النت|الإنترنت|الانترنت|الويب|جوجل)|search (the )?(web|internet)|google it)/i;
export const RECENCY_RE =
  /(20(2[4-9]|3[0-9])|أحدث|احدث|الأخبار|اخبار|أخبار|latest|news|سعر)/i;

export interface WebSearchGateOpts {
  /** طلب صريح من الواجهة (context.web === true) أو أداة web_search السحرية. */
  explicitWeb?: boolean;
  /** نية الرسالة من fastUnderstand — يهم فقط GENERAL_CHAT. */
  intent?: string | null;
  /**
   * نتيجة فحص Knowledge Base (Phase 5): true = المعلومة معتمدة في KB
   * (لا بحث)، false = فجوة معرفة (يُبحث)، null/undefined = غير متاح بعد.
   * محفوظ null حتى توفر Phase 5 — لا يغير السلوك الحالي.
   */
  kbHit?: boolean | null;
}

/**
 * بوابة «متى يبحث» — ترجع false افتراضيًا وتفتح فقط عند:
 *   (a) نية صريحة (زر الواجهة / صيغة أمر / أداة web_search)،
 *   (b) دردشة عامة بموضوع متغير زمنًا (RECENCY_RE)،
 *   (c) فجوة KB صريحة (kbHit === false — Phase 5).
 * ملاحظة: kbHit === true (المعلومة في KB) لا يفتح البحث — نفس معيار
 * الخروج في الوثيقة: «بدون بحث لو المعلومة في KB».
 */
export function shouldWebSearch(message: string, opts: WebSearchGateOpts = {}): boolean {
  if (opts.explicitWeb) return true;
  if (opts.kbHit === false) return true;
  const m = (message ?? "").trim();
  if (!m) return false;
  if (EXPLICIT_WEB_RE.test(m)) return true;
  return opts.intent === "GENERAL_CHAT" && RECENCY_RE.test(m);
}

/* -------------------------------------------------------------------------- */
/* 2) توسيع الاستعلامات — قوالب ثابتة، صفر LLM                                */
/* -------------------------------------------------------------------------- */

/**
 * صيغ الاستعلام (بسقوف WEB_RESEARCH_LIMITS):
 *   basic: [الأصل] (+ [الأصل + سنة + latest] لو recency) — ≤ 2 (التنويع
 *          overview للبحث العميق فقط: البحث basic ضمن "unified-ai" بلا
 *          خصم إضافي فنداء واحد هو الأساس).
 *   deep:  ما سبق + [الأصل + overview] — ≤ 3
 * التوسيع نصي ثابت فقط — لا استدلال ولا ترجمة (لا LLM).
 */
export function expandQueries(
  query: string,
  opts: { deep?: boolean; recency?: boolean; now?: Date } = {},
): string[] {
  const deep = opts.deep === true;
  const base = (query ?? "").trim().slice(0, WEB_RESEARCH_LIMITS.maxQueryLength);
  if (!base) return [];
  const year = (opts.now ?? new Date()).getFullYear();
  const candidates = [base];
  if (opts.recency) candidates.push(`${base} ${year} latest`);
  if (deep) candidates.push(`${base} overview`);
  const unique: string[] = [];
  for (const c of candidates) {
    const clamped = c.slice(0, WEB_RESEARCH_LIMITS.maxQueryLength);
    if (!unique.includes(clamped)) unique.push(clamped);
  }
  return unique.slice(0, deep ? WEB_RESEARCH_LIMITS.maxQueriesDeep : WEB_RESEARCH_LIMITS.maxQueriesBasic);
}

/* -------------------------------------------------------------------------- */
/* 3) تشغيل البحث متعدد الاستعلامات فوق webSearch الموجودة                    */
/* -------------------------------------------------------------------------- */

export type WebSearchFn = (query: string, opts?: { deep?: boolean }) => Promise<WebSearchOutcome>;

export interface RankedWebResult {
  title: string;
  url: string;
  snippet: string;
  tier: SourceTier;
  /** تاريخ النشر إن توفر مستقبلًا من webSearch — غير متاح حاليًا (غير مثبت). */
  publishedDate?: string;
}

export interface ResearchMeta {
  queriesUsed: string[];
  sourcesCount: number;
  topTier: SourceTier | null;
  /** أخطاء الاستعلامات الفاشلة (تُسجَّل ولا توقف العملية). */
  failedQueries: string[];
  deep: boolean;
}

export interface ResearchOutcome {
  ok: boolean;
  results: RankedWebResult[];
  meta: ResearchMeta;
}

/** تطبيع URL للـ dedupe: حرف صغير، بلا www/fragment، بلا slash نهائي. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    u.hash = "";
    const host = u.hostname.toLowerCase().startsWith("www.") ? u.hostname.toLowerCase().slice(4) : u.hostname.toLowerCase();
    const path = u.pathname.replace(/\/+$/, "");
    const query = u.search ? u.search.toLowerCase() : "";
    return `${u.protocol.toLowerCase()}//${host}${path}${query}`;
  } catch {
    return (url ?? "").trim().toLowerCase();
  }
}

/**
 * بحث متعدد الاستعلامات: توسيع → نداءات متوازية (allSettled — فشل استعلام
 * لا يوقف الباقي) → dedupe بالـ URL → ترتيب بالـ Tier (مستقر: داخل نفس
 * الـ tier يُحفظ ترتيب الوصول) → سقف maxCombinedResults.
 * النتيجة تُستهلك كبيانات Zone 2 عند الدمج — هذه الدالة لا تلمس أي prompt.
 */
export async function runWebResearch(
  query: string,
  opts: { deep?: boolean; recency?: boolean; now?: Date; search?: WebSearchFn } = {},
): Promise<ResearchOutcome> {
  const searchFn = opts.search ?? webSearch;
  const deep = opts.deep === true;
  const queries = expandQueries(query, { deep, recency: opts.recency, now: opts.now });
  const meta: ResearchMeta = { queriesUsed: queries, sourcesCount: 0, topTier: null, failedQueries: [], deep };

  if (queries.length === 0) return { ok: false, results: [], meta };

  const settled = await Promise.allSettled(queries.map((q) => searchFn(q, { deep })));

  const byUrl = new Map<string, RankedWebResult>();
  for (let i = 0; i < settled.length; i++) {
    const s = settled[i];
    if (s.status === "rejected") {
      meta.failedQueries.push(queries[i]);
      continue;
    }
    const outcome = s.value;
    if (!outcome.ok) {
      meta.failedQueries.push(queries[i]);
      continue;
    }
    for (const r of outcome.results) {
      if (!r.url) continue;
      const key = normalizeUrl(r.url);
      if (!key || byUrl.has(key)) continue;
      byUrl.set(key, {
        title: r.title,
        url: r.url,
        snippet: r.snippet,
        tier: rankDomain(r.url),
        ...(r as { publishedDate?: string }).publishedDate
          ? { publishedDate: (r as { publishedDate?: string }).publishedDate }
          : {},
      });
    }
  }

  const results = Array.from(byUrl.values())
    .sort((a, b) => a.tier - b.tier) // Array#sort مستقرة — الترتيب الداخلي محفوظ
    .slice(0, WEB_RESEARCH_LIMITS.maxCombinedResults);

  meta.sourcesCount = results.length;
  meta.topTier = results.length > 0 ? results[0].tier : null;
  return { ok: results.length > 0, results, meta };
}

/* -------------------------------------------------------------------------- */
/* 4) بناء الكتلة المرقمة — جاهزة كـ dataBlock (Zone 2 عند الدمج)              */
/* -------------------------------------------------------------------------- */

/**
 * كتلة النتائج المرقمة: [n] [Tn] العنوان — الرابط (+ التاريخ إن وجد)
 * ثم المقتطف. null لو لا نتائج. الترقيم يجعل الاستشهاد قابلاً للفحص
 * ([1]..[n] موجودة ضمن الكتلة فقط — Directive الالتزام يبقى Zone 1).
 */
export function buildResearchBlock(outcome: ResearchOutcome): string | null {
  if (!outcome.ok || outcome.results.length === 0) return null;
  const lines: string[] = [];
  outcome.results.forEach((r, i) => {
    const date = r.publishedDate ? ` (${r.publishedDate})` : "";
    lines.push(`[${i + 1}] ${tierLabel(r.tier)} ${r.title || r.url} — ${r.url}${date}`);
    if (r.snippet) lines.push(`    ${r.snippet}`);
  });
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* 6) مساعدات الكاش النقية — بلا شبكة ولا Supabase (السلك في S5)              */
/* -------------------------------------------------------------------------- */

export const WEB_CACHE_TTL_HOURS = 24;
export const WEB_CACHE_RECENCY_TTL_HOURS = 1;

/** تطبيع الاستعلام للمفتاح: بتر + تقليص فراغ + حروف صغيرة. */
export function normalizeQuery(query: string): string {
  return (query ?? "").trim().replace(/\s+/g, " ").toLowerCase().slice(0, WEB_RESEARCH_LIMITS.maxQueryLength);
}

/** مفتاح الكاش: sha256 على `${depth}:${normalized}` — حتمي وقابل للاختبار. */
export function buildCacheKey(query: string, depth: "basic" | "deep"): string {
  return createHash("sha256").update(`${depth}:${normalizeQuery(query)}`).digest("hex");
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** تسلسلات رقمية ≥ 7 (هواتف/أرقام قومية) — قد تمسك نطاق سنوات مثل 2015-2016؛
 *  مقصود: أمان نص السؤال المخزّن أولوية على دقته (يُخزَّن للمراجعة فقط). */
const DIGITS_RE = /\+?\(?\d[\d\s\-().]{5,}\d/g;

/** مسح أنماط PII من نص السؤال قبل تخزينه في web_search_cache (المشترك). */
export function scrubPii(text: string): string {
  return (text ?? "")
    .replace(EMAIL_RE, "[email]")
    .replace(DIGITS_RE, "[digits]")
    .trim();
}

export function cacheTtlHours(isRecency: boolean): number {
  return isRecency ? WEB_CACHE_RECENCY_TTL_HOURS : WEB_CACHE_TTL_HOURS;
}

export interface WebSearchCacheRow {
  cache_key: string;
  query_text: string;
  payload: { results: RankedWebResult[]; fetched_at: string };
  is_recency: boolean;
  created_at: string;
  expires_at: string;
}

export function computeExpiresAt(now: Date, isRecency: boolean): string {
  return new Date(now.getTime() + cacheTtlHours(isRecency) * 3600 * 1000).toISOString();
}

/** صف كاش جاهز للإدراج — query_text يُمسح من PII دائمًا قبل التخزين. */
export function toCacheRow(
  query: string,
  depth: "basic" | "deep",
  results: RankedWebResult[],
  opts: { now?: Date; isRecency?: boolean } = {},
): WebSearchCacheRow {
  const now = opts.now ?? new Date();
  const isRecency = opts.isRecency === true;
  return {
    cache_key: buildCacheKey(query, depth),
    query_text: scrubPii(query),
    payload: { results, fetched_at: now.toISOString() },
    is_recency: isRecency,
    created_at: now.toISOString(),
    expires_at: computeExpiresAt(now, isRecency),
  };
}

/** هل الصف صالح للاستخدام الآن (غير منتهي)؟ — فحص نقي بلا DB. */
export function isCacheRowFresh(row: Pick<WebSearchCacheRow, "expires_at">, now: Date = new Date()): boolean {
  const exp = Date.parse(row.expires_at);
  return Number.isFinite(exp) && exp > now.getTime();
}
