// lib/ai/web-research-server.ts
//
// Phase 6 S5 — سلك دمج محرك البحث (Web Research) في unified-ai route —
// الجانب السيرفري القابل للاختبار (الاختبارات تُحقن search/clients بلا شبكة).
//
// التسلسل (نقطة الدمج S5 من تقرير Phase 6):
//   1) بوابة shouldWebSearch (lib/ai/web-research.ts) — نفس مخرجات البوابة
//      القديمة حرفيًا (explicit/recency) وkbHit: null حتى توفر Phase 5.
//      مغلقة ⇒ gate_closed بلا أي نداء ولا كاش ولا عميل خدمة (صفر تكلفة).
//   2) سقوف سيرفر فقط — المعرّف داخلي ثابت (WEB_RESEARCH_DEEP_AGENT_ID =
//      "web_research_deep") ولا يُقبل من العميل أبدًا (نقطة أمنية من مراجعة
//      التكامل: context.agentId القادم من العميل لا يدخل هنا). الآلية نفسها
//      المطبقة في checkAgentRateLimit (عدّاد ai_credit_ledger.metadata.agent).
//      Basic = WEB_RESEARCH_BASIC_DAILY_LIMIT بنفس نمط العدّاد (fail-open).
//   3) الكاش المشترك web_search_cache (RLS deny-all — عميل خدمة فقط):
//      buildCacheKey + قراءة، والصف الصالح (isCacheRowFresh) ⇒ block من
//      payload بلا نداء Tavily وبلا أي خصم (cache-hit = صفر تكلفة).
//   4) cache-miss: البحث العميق يمر بـ guardAiAccessAndReserve بسعر
//      getCreditCost("web-research") (reserve — والفشل يُسترجع refund)،
//      ثم runWebResearch فوق webSearch المحقونة، ثم التخزين عبر toCacheRow
//      best-effort (لا يُنتظر ولا يكسر الرد)، والكتلة عبر buildResearchBlock.
//   5) الزوار (isGuest): basic فقط — بلا deep ولا حدود بحث إضافية ولا خصم
//      (سقفهم العام GUEST 5/24h مطبق في الراوث قبل هنا).
//
// ⚠️ الأمان: كل محتوى النتائج بيانات غير موثوقة — تُستهلك كتلة Zone 2 فقط
//    (dataBlocks داخل untrustedEnvelope في الراوث) ولا تُلصق بعد التجميع.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  WEB_RESEARCH_BASIC_DAILY_LIMIT,
  buildCacheKey,
  buildResearchBlock,
  isCacheRowFresh,
  runWebResearch,
  shouldWebSearch,
  toCacheRow,
  type ResearchOutcome,
  type RankedWebResult,
  type WebSearchFn,
} from "./web-research";
import { buildAgentRateLimitBody, checkAgentRateLimit } from "./rate-limit";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "./ai-credit-guard";
import { CURRENT_AI_MODEL } from "./model-access";
import { getCreditCost } from "./credit-pricing";

/**
 * معرّف عدّاد البحث العميق — داخلي ثابت لا يُقبل من العميل أبدًا.
 * موجود في AGENT_LIMITS (10/24h) ويتغذى من حجز البحث العميق نفسه
 * (guardAiAccessAndReserve agentId — metadata.agent في ai_credit_ledger).
 */
export const WEB_RESEARCH_DEEP_AGENT_ID = "web_research_deep";

/** معرّف عدّاد البحث basic في ai_credit_ledger.metadata.agent — سقفه WEB_RESEARCH_BASIC_DAILY_LIMIT. */
export const WEB_RESEARCH_BASIC_AGENT_ID = "web_research_basic";

const DAY_WINDOW_SECONDS = 24 * 3600;

export interface WebResearchGateDeps {
  /** عميل المستخدم — للحدود والكريدت (null/زائر ⇒ بلا حدود بحث ولا كريدت). */
  supabase: SupabaseClient | null;
  /** مصنع عميل الخدمة (web_search_cache — RLS deny-all) — يُستدعى عند الحاجة فقط. */
  serviceFactory: () => SupabaseClient;
  /** دالة البحث (webSearch) — تُحقن (mock في الاختبارات — لا مزودين حقيقيين). */
  search: WebSearchFn;
  userId: string | null;
  /** زائر (مجهول/غير مسجل): basic فقط — بلا deep ولا خصم. */
  isGuest: boolean;
  /** للاختبارات — الافتراضي الآن. */
  now?: Date;
}

export interface WebResearchRunOpts {
  query: string;
  /** طلب صريح (زر الواجهة أو صيغة أمر) — يفعّل البحث العميق للمسجّلين. */
  explicitWeb: boolean;
  /** نية الرسالة من fastUnderstand — تمر للبوابة كما هي. */
  intent?: string | null;
  /** حداثة (TTL ساعة الكاش + استعلام إضافي) — الراوث لا يمرره (سلوك قائم). */
  recency?: boolean;
}

export type WebResearchGateResult =
  /** البوابة مغلقة — لا شيء فعلنًا (null ⇒ لا شيء). */
  | { kind: "gate_closed" }
  /** رفض سقف سيرفر (429) أو كريدت (402/403/500) — جسم الرد جاهز كموافق أصلي. */
  | { kind: "refused"; status: number; body: Record<string, unknown> }
  /** تجاوز السقف اليومي للبحث basic — نتجاوز البحث بصمت (الشات يكمل). */
  | { kind: "skipped"; reason: "basic_limit" }
  | {
      kind: "ran";
      /** كتلة النتائج (buildResearchBlock) — null عند لا نتائج/فشل. */
      block: string | null;
      cacheHit: boolean;
      /** مرجع حجز البحث العميق (deep فقط) — refund تم داخليًا عند فشل البحث. */
      refId: string | null;
      /** وعد التخزين best-effort — المتصل لا ينتظره (لا يكسر الرد). */
      stored: Promise<void> | null;
    };

/**
 * سقف البحث basic اليومي — نفس آلية عدّاد AGENT_LIMITS (صفوف ai_reserve
 * في نافذة 24 ساعة تُفلتر على metadata.agent). fail-open على أي خطأ
 * (نفس موقف بقية حدود rate-limit). صفوف deep تُحتسب ضمن الميزانية اليومية
 * نفسها (الاستهلاك الأثقل يسحب من السقف ذاته).
 */
async function checkBasicWebResearchLimit(supabase: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const since = new Date(Date.now() - DAY_WINDOW_SECONDS * 1000).toISOString();
    const { data, error } = await supabase
      .from("ai_credit_ledger")
      .select("created_at, metadata")
      .eq("user_id", userId)
      .eq("reason", "ai_reserve")
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) {
      console.warn("[web-research-server] basic limit count failed (fail-open):", error.message);
      return false;
    }
    const used = ((data ?? []) as Array<{ metadata: unknown }>).filter((r) => {
      const agent = (r.metadata as Record<string, unknown> | null)?.agent;
      return agent === WEB_RESEARCH_BASIC_AGENT_ID || agent === WEB_RESEARCH_DEEP_AGENT_ID;
    }).length;
    return used >= WEB_RESEARCH_BASIC_DAILY_LIMIT;
  } catch (e) {
    console.warn("[web-research-server] basic limit check failed (fail-open):", e);
    return false;
  }
}

/**
 * البحث المؤجَّل خلف البوابة والكاش والسقوف — نقطة الدمج S5 كاملة.
 * لا تُلقي أبدًا (كل الفشل best-effort ⇒ block: null) عدا رفض الحدود/
 * الكريدت الذي يعود refused بجسم رد جاهز.
 */
export async function runWebResearchGated(
  deps: WebResearchGateDeps,
  opts: WebResearchRunOpts,
): Promise<WebResearchGateResult> {
  // 1) البوابة الضيقة — نفس مخرجات البوابة القديمة حرفيًا (kbHit: null).
  const gateOpen = shouldWebSearch(opts.query, {
    explicitWeb: opts.explicitWeb === true,
    intent: opts.intent ?? null,
    kbHit: null,
  });
  if (!gateOpen) return { kind: "gate_closed" };

  const isLoggedIn = Boolean(deps.userId && deps.supabase && !deps.isGuest);
  // البحث العميق: طلب صريح + مسجّل (الزوار basic فقط — بلا deep ولا خصم).
  const isDeep = opts.explicitWeb === true && isLoggedIn;

  // 2) سقوف سيرفر فقط — معرّف داخلي ثابت لا يُقبل من العميل.
  if (isDeep && deps.userId && deps.supabase) {
    const deepRate = await checkAgentRateLimit(deps.supabase, deps.userId, WEB_RESEARCH_DEEP_AGENT_ID);
    if (!deepRate.allowed) {
      // فشل بنية تحتية ⇒ 503 — لا بحث عميق مدفوع
      if ("degraded" in deepRate) {
        return {
          kind: "refused",
          status: 503,
          body: { ok: false, code: "RATE_LIMIT_UNAVAILABLE", error: "تعذّر التحقق من حدود الاستخدام حاليًا. حاول بعد قليل." },
        };
      }
      return { kind: "refused", status: 429, body: buildAgentRateLimitBody(deepRate) as Record<string, unknown> };
    }
  } else if (!isDeep && isLoggedIn && deps.userId && deps.supabase) {
    if (await checkBasicWebResearchLimit(deps.supabase, deps.userId)) {
      return { kind: "skipped", reason: "basic_limit" };
    }
  }

  const depth: "basic" | "deep" = isDeep ? "deep" : "basic";

  // 3) الكاش المشترك — عميل خدمة فقط (الجدول RLS deny-all للعملاء).
  let service: SupabaseClient | null = null;
  try {
    service = deps.serviceFactory();
  } catch (e) {
    console.warn("[web-research-server] service client unavailable (cache disabled, fail-open):", e);
  }
  if (service) {
    try {
      const cacheKey = buildCacheKey(opts.query, depth);
      const { data: cached, error } = await service
        .from("web_search_cache")
        .select("payload, expires_at")
        .eq("cache_key", cacheKey)
        .maybeSingle();
      if (!error && cached) {
        const row = cached as { payload?: { results?: RankedWebResult[] }; expires_at?: string };
        const results = Array.isArray(row.payload?.results) ? (row.payload?.results as RankedWebResult[]) : [];
        if (results.length > 0 && isCacheRowFresh({ expires_at: String(row.expires_at ?? "") }, deps.now ?? new Date())) {
          const outcome: ResearchOutcome = {
            ok: true,
            results,
            meta: { queriesUsed: [], sourcesCount: results.length, topTier: results[0]?.tier ?? null, failedQueries: [], deep: isDeep },
          };
          // cache-hit = صفر تكلفة: بلا reserve وبلا refund.
          return { kind: "ran", block: buildResearchBlock(outcome), cacheHit: true, refId: null, stored: null };
        }
      }
    } catch (e) {
      console.warn("[web-research-server] cache read failed (non-blocking):", e);
    }
  }

  // 4) كريدت البحث العميق — reserve فقط عند deep && cache-miss.
  let refId: string | null = null;
  if (isDeep && deps.userId && deps.supabase) {
    const guard = await guardAiAccessAndReserve(deps.supabase, deps.userId, CURRENT_AI_MODEL, {
      cost: getCreditCost("web-research"),
      agentId: WEB_RESEARCH_DEEP_AGENT_ID,
    });
    if (!guard.ok) {
      const body = (await guard.response.json().catch(() => null)) as Record<string, unknown> | null;
      return {
        kind: "refused",
        status: guard.response.status,
        body: body ?? { ok: false, error: "تعذر تنفيذ البحث العميق.", code: "WEB_RESEARCH_REFUSED" },
      };
    }
    refId = guard.refId || null;
  }

  // 5) التشغيل الفعلي فوق webSearch المحقونة.
  let outcome: ResearchOutcome;
  try {
    outcome = await runWebResearch(opts.query, {
      deep: isDeep,
      recency: opts.recency === true,
      search: deps.search,
      now: deps.now,
    });
  } catch (e) {
    console.warn("[web-research-server] research failed:", e);
    if (refId && deps.userId && deps.supabase) await refundAiCreditIfNeeded(deps.supabase, deps.userId, refId);
    return { kind: "ran", block: null, cacheHit: false, refId, stored: null };
  }

  if (!outcome.ok) {
    // فشل البحث بعد الحجز ⇒ refund (نفس نمط فشل المزود في الراوث).
    if (refId && deps.userId && deps.supabase) await refundAiCreditIfNeeded(deps.supabase, deps.userId, refId);
    return { kind: "ran", block: null, cacheHit: false, refId, stored: null };
  }

  // 6) التخزين best-effort — لا يُنتظر ولا يكسر الرد (الوعد يُعاد للاختبارات).
  let stored: Promise<void> | null = null;
  if (service && outcome.results.length > 0) {
    const row = toCacheRow(opts.query, depth, outcome.results, {
      now: deps.now,
      isRecency: opts.recency === true,
    });
    stored = Promise.resolve(service.from("web_search_cache").insert(row))
      .then(() => undefined)
      .catch((e) => console.warn("[web-research-server] cache store failed (best-effort):", e));
  }

  return { kind: "ran", block: buildResearchBlock(outcome), cacheHit: false, refId, stored };
}
