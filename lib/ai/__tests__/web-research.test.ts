// Phase 6 — اختبارات Web Research & Discovery (التحضير المستقل S1-S4).
// كل الاختبارات mock بلا شبكة ولا مزودين حقيقيين — البحث يمر عبر WebSearchFn
// محقونة، ومساعدات الكاش نقية بلا Supabase.
import { describe, expect, it } from "vitest";
import {
  WEB_CACHE_RECENCY_TTL_HOURS,
  WEB_CACHE_TTL_HOURS,
  WEB_RESEARCH_BASIC_DAILY_LIMIT,
  WEB_RESEARCH_LIMITS,
  buildCacheKey,
  buildResearchBlock,
  cacheTtlHours,
  computeExpiresAt,
  expandQueries,
  isCacheRowFresh,
  normalizeQuery,
  normalizeUrl,
  rankDomain,
  runWebResearch,
  shouldWebSearch,
  scrubPii,
  toCacheRow,
  type RankedWebResult,
  type WebSearchFn,
} from "@/lib/ai/web-research";
import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";
import { AGENT_LIMITS } from "@/lib/ai/rate-limit";

/* ───────────────────────── 1) rankDomain — ترتيب الموثوقية ───────────────────────── */

describe("rankDomain — Tier 1 أكاديمي/رسمي", () => {
  it("نطاقات القائمة الثابتة", () => {
    expect(rankDomain("https://arxiv.org/abs/2401.12345")).toBe(1);
    expect(rankDomain("https://www.nature.com/articles/x")).toBe(1);
    expect(rankDomain("https://who.int/news/x")).toBe(1);
    expect(rankDomain("https://pubmed.ncbi.nlm.nih.gov/123")).toBe(1); // subdomain لـ nih.gov
  });

  it("لاحقات .edu / .gov / .ac. حتى في نطاق غير مدرج", () => {
    expect(rankDomain("https://mit.edu/course/6")).toBe(1);
    expect(rankDomain("https://cairo.edu.eg/x")).toBe(1);
    expect(rankDomain("https://www.ox.ac.uk/x")).toBe(1);
  });
});

describe("rankDomain — Tier 2 تعليمي/مرجعي", () => {
  it("نطاقات القائمة الثابتة", () => {
    expect(rankDomain("https://en.wikipedia.org/wiki/Photosynthesis")).toBe(2);
    expect(rankDomain("https://stackoverflow.com/q/123")).toBe(2);
    expect(rankDomain("https://developer.mozilla.org/en-US/docs/x")).toBe(2);
  });

  it("نطاق غير مدرج = الافتراضي المحايد، ورابط تالف لا يكسر الدالة", () => {
    expect(rankDomain("https://some-random-site.net/lesson")).toBe(2);
    expect(rankDomain("not a url at all")).toBe(2);
    expect(rankDomain("")).toBe(2);
  });
});

describe("rankDomain — Tier 3 UGC", () => {
  it("منصات المحتوى من المستخدمين", () => {
    expect(rankDomain("https://www.reddit.com/r/learnmath/comments/x")).toBe(3);
    expect(rankDomain("https://x.com/someone/status/1")).toBe(3);
    expect(rankDomain("https://www.tiktok.com/@user/video/1")).toBe(3);
    expect(rankDomain("https://medium.com/@user/post")).toBe(3);
  });
});

/* ───────────────────────── 2) expandQueries — السقوف والتوسيع ───────────────────────── */

describe("expandQueries — قوالب ثابتة صفر LLM", () => {
  it("basic بلا حداثة = الاستعلام الأصل فقط", () => {
    expect(expandQueries("بنية الخلية")).toEqual(["بنية الخلية"]);
  });

  it("basic + حداثة = استعلامان (≤ سقف basic)", () => {
    const qs = expandQueries("أخبار الذكاء الاصطناعي", { recency: true, now: new Date("2026-01-15") });
    expect(qs).toHaveLength(2);
    expect(qs[1]).toContain("2026");
  });

  it("deep + حداثة = 3 استعلامات (السقف الأعلى) وبلا تكرار", () => {
    const qs = expandQueries("quantum computing", { deep: true, recency: true, now: new Date("2026-01-15") });
    expect(qs).toHaveLength(WEB_RESEARCH_LIMITS.maxQueriesDeep);
    expect(new Set(qs).size).toBe(qs.length);
    expect(qs[0]).toBe("quantum computing");
  });

  it("deep بلا حداثة = استعلامان (أصل + تنويع overview)", () => {
    expect(expandQueries("loops في بايثون", { deep: true })).toEqual(["loops في بايثون", "loops في بايثون overview"]);
  });

  it("السقوف صارمة حتى لو زادت الصيغ", () => {
    expect(expandQueries("x", { deep: true, recency: true }).length).toBeLessThanOrEqual(WEB_RESEARCH_LIMITS.maxQueriesDeep);
    expect(expandQueries("x", { recency: true }).length).toBeLessThanOrEqual(WEB_RESEARCH_LIMITS.maxQueriesBasic);
  });

  it("استعلام فارغ = لا صيغ، والبتر عند maxQueryLength", () => {
    expect(expandQueries("   ")).toEqual([]);
    const long = "a".repeat(500);
    for (const q of expandQueries(long, { deep: true, recency: true })) {
      expect(q.length).toBeLessThanOrEqual(WEB_RESEARCH_LIMITS.maxQueryLength);
    }
  });
});

/* ───────────────────────── 3) runWebResearch — دمج وdedupe ومقاومة فشل ───────────────────────── */

function outcome(results: { title: string; url: string; snippet: string }[]) {
  return { ok: results.length > 0, results, error: undefined };
}

describe("runWebResearch فوق webSearch محقونة (mock)", () => {
  it("يدمج نتائج الاستعلامات ويزيل التكرار بالـ URL (www/fragment/slash)", async () => {
    const search: WebSearchFn = async () =>
      outcome([
        { title: "A", url: "https://arxiv.org/abs/1", snippet: "ورقة" },
        { title: "B", url: "https://en.wikipedia.org/wiki/X", snippet: "مرجع" },
      ]);
    const r1 = await runWebResearch("q", { search });
    // نفس النتيجة من كل استعلام — dedupe بالتطبيع (fragment/slash لا تغير الهوية)
    const searchDup: WebSearchFn = async (q) =>
      outcome([
        q === "q"
          ? { title: "A", url: "https://arxiv.org/abs/1", snippet: "ورقة" }
          : { title: "A dup", url: "https://arxiv.org/abs/1#section", snippet: "ورقة" },
        { title: "B", url: "https://en.wikipedia.org/wiki/X/", snippet: "مرجع" },
      ]);
    const r2 = await runWebResearch("q", { deep: true, recency: true, search: searchDup });
    expect(r2.results.map((x) => normalizeUrl(x.url))).toEqual(r1.results.map((x) => normalizeUrl(x.url)));
    expect(new Set(r2.results.map((x) => normalizeUrl(x.url))).size).toBe(r2.results.length);
  });

  it("يرتب بالـ Tier تصاعديًا (Tier 1 أولًا) مع بقاء ترتيب الداخل مستقرًا", async () => {
    const search: WebSearchFn = async () =>
      outcome([
        { title: "reddit", url: "https://reddit.com/r/x", snippet: "s" },
        { title: "wiki", url: "https://wikipedia.org/wiki/x", snippet: "s" },
        { title: "arxiv", url: "https://arxiv.org/abs/1", snippet: "s" },
        { title: "wiki2", url: "https://britannica.com/x", snippet: "s" },
      ]);
    const r = await runWebResearch("q", { search });
    expect(r.results.map((x) => x.tier)).toEqual([1, 2, 2, 3]);
    expect(r.meta.topTier).toBe(1);
  });

  it("فشل استعلام واحد (رمي أو !ok) لا يوقف الباقي — يُسجَّل في failedQueries", async () => {
    const search: WebSearchFn = async (q) => {
      if (q.includes("latest")) throw new Error("timeout");
      if (q.includes("overview")) return { ok: false, results: [], error: "TAVILY_FAILED" };
      return outcome([{ title: "A", url: "https://arxiv.org/abs/1", snippet: "s" }]);
    };
    const r = await runWebResearch("q", { deep: true, recency: true, search });
    expect(r.ok).toBe(true);
    expect(r.results).toHaveLength(1);
    expect(r.meta.failedQueries).toHaveLength(2);
  });

  it("كل الاستعلامات تفشل ⇒ ok=false بلا نتائج", async () => {
    const search: WebSearchFn = async () => ({ ok: false, results: [], error: "TAVILY_NOT_CONFIGURED" });
    const r = await runWebResearch("q", { search });
    expect(r.ok).toBe(false);
    expect(r.results).toEqual([]);
    expect(r.meta.failedQueries.length).toBeGreaterThan(0);
  });

  it("سقف النتائج المدموجة maxCombinedResults مطبق", async () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      title: `t${i}`,
      url: `https://site${i}.edu/page`,
      snippet: "s",
    }));
    const r = await runWebResearch("q", { search: async () => outcome(many) });
    expect(r.results.length).toBeLessThanOrEqual(WEB_RESEARCH_LIMITS.maxCombinedResults);
  });

  it("كل نداء يمر بالسقف: basic ≤2 وdeep ≤3 استعلامات", async () => {
    const basic = { n: 0 };
    const deep = { n: 0 };
    await runWebResearch("q", { recency: true, search: async () => { basic.n++; return outcome([]); } });
    await runWebResearch("q", { deep: true, recency: true, search: async () => { deep.n++; return outcome([]); } });
    expect(basic.n).toBeLessThanOrEqual(WEB_RESEARCH_LIMITS.maxQueriesBasic);
    expect(deep.n).toBeLessThanOrEqual(WEB_RESEARCH_LIMITS.maxQueriesDeep);
  });
});

/* ───────────────────────── 4) buildResearchBlock — الكتلة المرقمة ───────────────────────── */

describe("buildResearchBlock", () => {
  it("يرقم [1]..[n] مع بادئة Tier والرابط والمقتطف", () => {
    const results: RankedWebResult[] = [
      { title: "ورقة", url: "https://arxiv.org/abs/1", snippet: "ملخص الورقة", tier: 1 },
      { title: "موسوعة", url: "https://wikipedia.org/wiki/X", snippet: "", tier: 2 },
    ];
    const block = buildResearchBlock({ ok: true, results, meta: {} as never });
    expect(block).toContain("[1] [T1] ورقة — https://arxiv.org/abs/1");
    expect(block).toContain("ملخص الورقة");
    expect(block).toContain("[2] [T2] موسوعة — https://wikipedia.org/wiki/X");
    expect(block!.split("\n").filter((l) => l.startsWith("[") && !l.startsWith("    "))).toHaveLength(2);
  });

  it("يعرض publishedDate إن وجد، ويرجع null بلا نتائج", () => {
    const block = buildResearchBlock({
      ok: true,
      results: [{ title: "خبر", url: "https://nature.com/x", snippet: "s", tier: 1, publishedDate: "2026-01-01" }],
      meta: {} as never,
    });
    expect(block).toContain("(2026-01-01)");
    expect(buildResearchBlock({ ok: false, results: [], meta: {} as never })).toBeNull();
  });
});

/* ───────────────────────── 5) shouldWebSearch — بوابة ضيقة (جدول الحقيقة) ───────────────────────── */

describe("shouldWebSearch — false افتراضيًا (فلسفة shouldEscalateToLlm)", () => {
  it("يرفض افتراضيًا وبلا رسالة", () => {
    expect(shouldWebSearch("")).toBe(false);
    expect(shouldWebSearch("اشرح لي بنية الخلية")).toBe(false);
  });

  it("(a) يفتح على النية الصريحة: علم الواجهة أو صيغة الأمر", () => {
    expect(shouldWebSearch("أي شيء", { explicitWeb: true })).toBe(true);
    expect(shouldWebSearch("ابحث في النت عن أسعار اللابتوبات")).toBe(true);
    expect(shouldWebSearch("search the web for x")).toBe(true);
    expect(shouldWebSearch("دور في جوجل عن x")).toBe(true);
    // النية الصريحة تتفوق حتى لو المعلومة موجودة في KB (طلب الطالب حاكم)
    expect(shouldWebSearch("ابحث في النت", { kbHit: true })).toBe(true);
  });

  it("(b) يفتح على GENERAL_CHAT + حداثة فقط، ويرفض غير ذلك", () => {
    expect(shouldWebSearch("أحدث إصدارات بايثون؟", { intent: "GENERAL_CHAT" })).toBe(true);
    expect(shouldWebSearch("أخبار الفيزياء 2026", { intent: "GENERAL_CHAT" })).toBe(true);
    // توازي البوابة الحالية (route.ts RECENCY_RE): ذكر سنة داخل GENERAL_CHAT
    // يفتح البحث حتى في سؤال تعليمي — سلوك قائم يُحافظ عليه عند الدمج.
    expect(shouldWebSearch("اشرح لي التموج الكمي 2026", { intent: "GENERAL_CHAT" })).toBe(true);
    expect(shouldWebSearch("سعر الدولار اليوم", { intent: "EXPLAIN" })).toBe(false);
    expect(shouldWebSearch("اشرح لي بنية الخلية", { intent: "GENERAL_CHAT" })).toBe(false);
  });

  it("(c) فجوة KB (kbHit=false) تفتح البحث، ووجود المعلومة في KB (true) لا يفتحه", () => {
    expect(shouldWebSearch("اشرح لي xyz المحاضرة", { kbHit: false })).toBe(true);
    expect(shouldWebSearch("اشرح لي بنية الخلية", { kbHit: true })).toBe(false);
    expect(shouldWebSearch("اشرح لي بنية الخلية", { kbHit: null })).toBe(false); // Phase 5 غير متاح
    expect(shouldWebSearch("اشرح لي بنية الخلية")).toBe(false);
  });
});

/* ───────────────────────── 6) مساعدات الكاش النقية ───────────────────────── */

describe("مساعدات الكاش — normalization ومفتاح sha256", () => {
  it("normalizeQuery: تقليص فراغ + حروف صغيرة + بتر", () => {
    expect(normalizeQuery("  What   is   DNA?  ")).toBe("what is dna?");
    expect(normalizeQuery("ا".repeat(400)).length).toBe(WEB_RESEARCH_LIMITS.maxQueryLength);
  });

  it("buildCacheKey: حتمي، ومستقر للاستعلامات المتكافئة، ومختلف بالعمق", () => {
    const k1 = buildCacheKey("  What is   DNA ", "basic");
    const k2 = buildCacheKey("what is dna", "basic");
    const k3 = buildCacheKey("what is dna", "deep");
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("scrubPii — مسح PII قبل تخزين query_text", () => {
  it("يمسح البريد وأرقام الهواتف/الأرقام الطويلة", () => {
    expect(scrubPii("راسلني على student@mail.com عن الدرس")).toBe("راسلني على [email] عن الدرس");
    expect(scrubPii("رقمي 01012345678 كلمني")).toBe("رقمي [digits] كلمني");
    expect(scrubPii("+201012345678")).toBe("[digits]");
  });

  it("يحافظ على النص الطبيعي والاستعلامات العربية", () => {
    expect(scrubPii("اشرح لي عملية البناء الضوئي خطوة بخطوة")).toBe("اشرح لي عملية البناء الضوئي خطوة بخطوة");
    expect(scrubPii("what is photosynthesis")).toBe("what is photosynthesis");
  });
});

describe("TTL وصف الكاش", () => {
  const now = new Date("2026-01-15T10:00:00.000Z");

  it("TTL: 24 ساعة عادي و1 ساعة للحداثة", () => {
    expect(WEB_CACHE_TTL_HOURS).toBe(24);
    expect(WEB_CACHE_RECENCY_TTL_HOURS).toBe(1);
    expect(cacheTtlHours(false)).toBe(24);
    expect(cacheTtlHours(true)).toBe(1);
    expect(computeExpiresAt(now, false)).toBe("2026-01-16T10:00:00.000Z");
    expect(computeExpiresAt(now, true)).toBe("2026-01-15T11:00:00.000Z");
  });

  it("toCacheRow: المفتاح صحيح، query_text ممسوح من PII، الحقول مكتملة", () => {
    const results: RankedWebResult[] = [{ title: "t", url: "https://arxiv.org/abs/1", snippet: "s", tier: 1 }];
    const row = toCacheRow("اسألني على me@student.edu عن xyz", "basic", results, { now, isRecency: false });
    expect(row.cache_key).toBe(buildCacheKey("اسألني على me@student.edu عن xyz", "basic"));
    expect(row.query_text).not.toContain("@");
    expect(row.payload.results).toEqual(results);
    expect(row.payload.fetched_at).toBe(now.toISOString());
    expect(row.is_recency).toBe(false);
    expect(row.expires_at).toBe(computeExpiresAt(now, false));
  });

  it("isCacheRowFresh: صالح قبل انتهاء الصلاحية ومنتهٍ بعدها", () => {
    const row = toCacheRow("q", "basic", [], { now });
    expect(isCacheRowFresh(row, new Date("2026-01-15T12:00:00.000Z"))).toBe(true);
    expect(isCacheRowFresh(row, new Date("2026-01-20T12:00:00.000Z"))).toBe(false);
  });

  it("تكامل نقي: نتائج runWebResearch تُحوَّل لصف كاش صالح (بلا شبكة ولا DB)", async () => {
    const search: WebSearchFn = async () => outcome([{ title: "A", url: "https://arxiv.org/abs/1", snippet: "s" }]);
    const r = await runWebResearch("q", { search });
    const row = toCacheRow("q", "basic", r.results, { now });
    expect(row.payload.results[0].tier).toBe(1);
    expect(isCacheRowFresh(row, new Date(now.getTime() + 3600_000))).toBe(true);
  });
});

/* ───────────────────────── 7) التسعير والسقوف — ثوابت موثقة ───────────────────────── */

describe("ثوابت التكلفة والسقوف (Phase 6)", () => {
  it("CREDIT_COSTS[\"web-research\"] = 2 (توثيق البحث العميق)", () => {
    expect(CREDIT_COSTS["web-research"]).toBe(2);
  });

  it("AGENT_LIMITS.web_research_deep: سقف 10/يوم للبحث العميق", () => {
    const lim = AGENT_LIMITS.web_research_deep;
    expect(lim.limit).toBe(10);
    expect(lim.windowHours).toBe(24);
    expect(lim.windowSeconds).toBe(24 * 3600);
  });

  it("WEB_RESEARCH_BASIC_DAILY_LIMIT = 20 لكل طالب/يوم", () => {
    expect(WEB_RESEARCH_BASIC_DAILY_LIMIT).toBe(20);
  });
});
