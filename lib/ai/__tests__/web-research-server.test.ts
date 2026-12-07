// Phase 6 S5 — اختبارات سلك دمج محرك البحث (web-research-server).
// كل شيء mock: search محقونة (بلا Tavily)، وعميلا Supabase stubs (بلا قاعدة
// حقيقية) — نقية بالكامل وقابلة للتشغيل دون أي مزود.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  WEB_RESEARCH_BASIC_AGENT_ID,
  WEB_RESEARCH_DEEP_AGENT_ID,
  runWebResearchGated,
  type WebResearchGateDeps,
} from "@/lib/ai/web-research-server";
import { buildCacheKey, type WebSearchFn } from "@/lib/ai/web-research";

/* ───────────────────────── stubs ───────────────────────── */

interface RpcCall { fn: string; args: Record<string, unknown> | undefined }

/** عميل مستخدم stub: عدّاد ledger (صفوف metadata.agent) + RPC مسجلة. */
function makeUserClient(opts: {
  ledgerAgents?: string[];
  reserveError?: { message: string } | null;
} = {}) {
  const rpcCalls: RpcCall[] = [];
  const rows = (opts.ledgerAgents ?? []).map((agent) => ({ created_at: new Date().toISOString(), metadata: { agent } }));
  const client = {
    from() {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        gte: () => q,
        order: () => q,
        limit: () => q,
        then(onFulfilled?: (r: { data: unknown; error: unknown }) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(onFulfilled);
        },
      };
      return q;
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      if (fn === "reserve_ai_credit") {
        // الشكل الحي للدالة (RETURNS TABLE) — success=false عند الرفض بلا استثناء
        if (opts.reserveError) return Promise.resolve({ data: null, error: opts.reserveError });
        return Promise.resolve({ data: [{ success: true, already_existed: false, balance: 100 }], error: null });
      }
      return Promise.resolve({ data: false, error: null });
    },
  };
  return { client: client as unknown as SupabaseClient, rpcCalls };
}

/** عميل خدمة stub: web_search_cache قراءة (maybeSingle) + كتابة (insert). */
function makeServiceClient(opts: {
  cachedRow?: { payload: { results: unknown[] }; expires_at: string } | null;
  failInsert?: boolean;
} = {}) {
  const inserts: unknown[] = [];
  const state = { cacheKeyRead: null as string | null };
  const table = {
    select: () => table,
    eq: (_col: string, val: string) => {
      state.cacheKeyRead = val;
      return table;
    },
    maybeSingle: () => Promise.resolve({ data: opts.cachedRow ?? null, error: null }),
    insert: (row: unknown) => {
      inserts.push(row);
      if (opts.failInsert) return Promise.reject(new Error("insert failed"));
      return Promise.resolve({ data: null, error: null });
    },
  };
  const client = { from: () => table };
  return { client: client as unknown as SupabaseClient, inserts, state };
}

function searchMock(results: Array<{ title: string; url: string; snippet: string }> | null, fail = false) {
  const calls: string[] = [];
  const search: WebSearchFn = async (q) => {
    calls.push(q);
    if (fail) return { ok: false, results: [], error: "TAVILY_NOT_CONFIGURED" };
    return { ok: (results?.length ?? 0) > 0, results: results ?? [], error: undefined };
  };
  return { search, calls };
}

function makeDeps(over: Partial<WebResearchGateDeps> & { user?: ReturnType<typeof makeUserClient>; service?: ReturnType<typeof makeServiceClient> }): WebResearchGateDeps & { user: ReturnType<typeof makeUserClient>; service: ReturnType<typeof makeServiceClient> } {
  const user = over.user ?? makeUserClient();
  const service = over.service ?? makeServiceClient();
  const deps: WebResearchGateDeps = {
    supabase: over.supabase !== undefined ? over.supabase : user.client,
    serviceFactory: over.serviceFactory ?? (() => service.client),
    search: over.search ?? searchMock([{ title: "ورقة", url: "https://arxiv.org/abs/1", snippet: "s" }]).search,
    userId: over.userId !== undefined ? over.userId : "user-1",
    isGuest: over.isGuest ?? false,
    now: over.now ?? new Date("2026-01-15T10:00:00.000Z"),
  };
  return { ...deps, user, service };
}

const DEEP_QUERY = "ابحث في النت عن أسعار اللابتوبات";
const BASIC_QUERY = "سعر الدولار اليوم";

/* ───────────────────────── 1) cache-hit: صفر نداءات وصفر خصم ───────────────────────── */

describe("S5 — cache-hit: لا Tavily ولا خصم", () => {
  it("صف كاش صالح ⇒ block من payload، بلا نداء search وبلا reserve", async () => {
    const cachedResults = [{ title: "مخزنة", url: "https://nature.com/x", snippet: "s", tier: 1 }];
    const search = searchMock(null); // لو اتنادى كانت فشلت الاختبارات
    const svc = makeServiceClient({
      cachedRow: { payload: { results: cachedResults }, expires_at: new Date(Date.now() + 3600_000).toISOString() },
    });
    const deps = makeDeps({ search: search.search, service: svc });
    const res = await runWebResearchGated(deps, { query: DEEP_QUERY, explicitWeb: true, intent: null });

    expect(res.kind).toBe("ran");
    if (res.kind !== "ran") return;
    expect(res.cacheHit).toBe(true);
    expect(res.refId).toBeNull();
    expect(res.block).toContain("مخزنة");
    expect(res.block).toContain("https://nature.com/x");
    expect(search.calls).toHaveLength(0);
    // صفر خصم: لا reserve_ai_credit ولا refund
    expect(deps.user.rpcCalls.filter((c) => c.fn === "reserve_ai_credit")).toHaveLength(0);
    expect(deps.user.rpcCalls.filter((c) => c.fn === "refund_ai_credit")).toHaveLength(0);
    // مفتاح الكاش المقروء صحيح (deep)
    expect(svc.state.cacheKeyRead).toBe(buildCacheKey(DEEP_QUERY, "deep"));
  });

  it("صف كاش منتهي ⇒ يُتجاهل (يُشغل البحث)", async () => {
    const search = searchMock([{ title: "طازة", url: "https://arxiv.org/abs/2", snippet: "s" }]);
    const svc = makeServiceClient({
      cachedRow: { payload: { results: [{ title: "قديمة", url: "https://x.com/a", snippet: "s", tier: 1 }] }, expires_at: "2020-01-01T00:00:00.000Z" },
    });
    const deps = makeDeps({ search: search.search, service: svc, isGuest: true, userId: null, supabase: null });
    const res = await runWebResearchGated(deps, { query: BASIC_QUERY, explicitWeb: false, intent: "GENERAL_CHAT" });
    expect(search.calls.length).toBeGreaterThan(0);
    if (res.kind === "ran") expect(res.cacheHit).toBe(false);
  });
});

/* ───────────────────────── 2) cache-miss: تشغيل + تخزين best-effort ───────────────────────── */

describe("S5 — cache-miss: runWebResearch + تخزين best-effort", () => {
  it("يخزن صف الكاش بالمفتاح الصحيح (basic) ولا يخصم شيئًا، والتخزين best-effort عند فشله", async () => {
    const search = searchMock([{ title: "A", url: "https://arxiv.org/abs/1", snippet: "s" }]);
    const failing = makeServiceClient({ failInsert: true });
    const deps = makeDeps({ search: search.search, service: failing, isGuest: true, userId: null, supabase: null });
    const res = await runWebResearchGated(deps, { query: BASIC_QUERY, explicitWeb: false, intent: "GENERAL_CHAT" });

    expect(res.kind).toBe("ran");
    if (res.kind !== "ran") return;
    expect(res.cacheHit).toBe(false);
    expect(res.block).toContain("[1]");
    expect(search.calls).toHaveLength(1); // basic بلا حداثة = استعلام واحد
    expect(failing.inserts).toHaveLength(1);
    const row = failing.inserts[0] as { cache_key: string; is_recency: boolean };
    expect(row.cache_key).toBe(buildCacheKey(BASIC_QUERY, "basic"));
    expect(row.is_recency).toBe(false);
    // best-effort: فشل الإدراج لا يكسر النتيجة
    await expect(res.stored).resolves.toBeUndefined();
    // الزائر/الbasic: صفر خصم
    expect(deps.user.rpcCalls).toHaveLength(0);
  });

  it("فشل البحث كله (deep) ⇒ block null + refund الحجز", async () => {
    const search = searchMock(null, true);
    const deps = makeDeps({ search: search.search });
    const res = await runWebResearchGated(deps, { query: DEEP_QUERY, explicitWeb: true, intent: null });

    expect(res.kind).toBe("ran");
    if (res.kind !== "ran") return;
    expect(res.block).toBeNull();
    expect(res.refId).not.toBeNull();
    expect(deps.user.rpcCalls.filter((c) => c.fn === "reserve_ai_credit")).toHaveLength(1);
    const refund = deps.user.rpcCalls.filter((c) => c.fn === "refund_ai_credit");
    expect(refund).toHaveLength(1);
    expect((refund[0].args as { p_ref_id: string }).p_ref_id).toBe(res.refId);
  });
});

/* ───────────────────────── 3) البوابة مغلقة ⇒ صفر نداءات ───────────────────────── */

describe("S5 — shouldWebSearch false ⇒ صفر نداءات ولا عملاء", () => {
  it("رسالة عادية بلا نية ⇒ gate_closed بلا كاش ولا بحث", async () => {
    const search = searchMock(null);
    let serviceBuilt = 0;
    const deps = makeDeps({
      search: search.search,
      serviceFactory: () => {
        serviceBuilt++;
        return makeServiceClient().client;
      },
    });
    const res = await runWebResearchGated(deps, { query: "اشرح لي بنية الخلية", explicitWeb: false, intent: null });

    expect(res).toEqual({ kind: "gate_closed" });
    expect(search.calls).toHaveLength(0);
    expect(serviceBuilt).toBe(0);
    expect(deps.user.rpcCalls).toHaveLength(0);
  });
});

/* ───────────────────────── 4) البحث العميق: سقف سيرفر + reserve/refund ───────────────────────── */

describe("S5 — deep: سقف سيرفر بمعرّف داخلي (لا يُقبل من العميل)", () => {
  it("عدّاد web_research_deep ممتلئ (10/24h) ⇒ رفض 429 AGENT_RATE_LIMIT بلا بحث وبلا حجز", async () => {
    const search = searchMock(null);
    const user = makeUserClient({ ledgerAgents: Array.from({ length: 10 }, () => WEB_RESEARCH_DEEP_AGENT_ID) });
    const deps = makeDeps({ search: search.search, user });
    const res = await runWebResearchGated(deps, { query: DEEP_QUERY, explicitWeb: true, intent: null });

    expect(res.kind).toBe("refused");
    if (res.kind !== "refused") return;
    expect(res.status).toBe(429);
    expect((res.body as { code?: string }).code).toBe("AGENT_RATE_LIMIT");
    expect(search.calls).toHaveLength(0);
    expect(deps.user.rpcCalls.filter((c) => c.fn === "reserve_ai_credit")).toHaveLength(0);
  });

  it("deep مسموح ⇒ reserve بسعر getCreditCost(\"web-research\") ومعرّف العدّاد الداخلي", async () => {
    const search = searchMock([{ title: "A", url: "https://arxiv.org/abs/1", snippet: "s" }]);
    const deps = makeDeps({ search: search.search });
    const res = await runWebResearchGated(deps, { query: DEEP_QUERY, explicitWeb: true, intent: null });

    expect(res.kind).toBe("ran");
    if (res.kind !== "ran") return;
    expect(res.refId).not.toBeNull();
    expect(res.cacheHit).toBe(false);
    const reserve = deps.user.rpcCalls.find((c) => c.fn === "reserve_ai_credit");
    expect(reserve).toBeDefined();
    expect((reserve!.args as { p_amount: number }).p_amount).toBe(2); // getCreditCost("web-research") = 2
    expect((reserve!.args as { p_agent: string }).p_agent).toBe(WEB_RESEARCH_DEEP_AGENT_ID);
    // لا refund عند النجاح
    expect(deps.user.rpcCalls.filter((c) => c.fn === "refund_ai_credit")).toHaveLength(0);
  });

  it("deep ورصيد لا يكفي ⇒ رفض 402 INSUFFICIENT_CREDITS بلا بحث", async () => {
    const search = searchMock(null);
    const user = makeUserClient({ reserveError: { message: "insufficient credits" } });
    const deps = makeDeps({ search: search.search, user });
    const res = await runWebResearchGated(deps, { query: DEEP_QUERY, explicitWeb: true, intent: null });

    expect(res.kind).toBe("refused");
    if (res.kind !== "refused") return;
    expect(res.status).toBe(402);
    expect((res.body as { code?: string }).code).toBe("INSUFFICIENT_CREDITS");
    expect(search.calls).toHaveLength(0);
  });

  it("الزائر بطلب صريح ⇒ basic فقط: بلا deep وبلا عدّاد وبلا خصم", async () => {
    const search = searchMock([{ title: "A", url: "https://arxiv.org/abs/1", snippet: "s" }]);
    const user = makeUserClient({ ledgerAgents: Array.from({ length: 50 }, () => WEB_RESEARCH_DEEP_AGENT_ID) });
    const deps = makeDeps({ search: search.search, user, isGuest: true, userId: "anon-1", supabase: makeUserClient().client });
    const res = await runWebResearchGated(deps, { query: DEEP_QUERY, explicitWeb: true, intent: null });

    expect(res.kind).toBe("ran");
    if (res.kind !== "ran") return;
    expect(res.refId).toBeNull(); // بلا خصم
    expect(search.calls).toHaveLength(1); // basic: استعلام واحد (لا deep expansion)
    // مفتاح الكاش basic وليس deep — التخزين على basic
    // (الزائر: لا عدّاد deep ولا basic — سقفه العام GUEST فوق في الراوث)
  });
});

/* ───────────────────────── 5) السقف اليومي basic (نفس آلية العدّاد) ───────────────────────── */

describe("S5 — basic: WEB_RESEARCH_BASIC_DAILY_LIMIT (fail-open)", () => {
  it("تجاوز 20 عملية basic/24h ⇒ skipped (الشات يكمل بلا بحث)", async () => {
    const search = searchMock(null);
    const user = makeUserClient({ ledgerAgents: Array.from({ length: 20 }, () => WEB_RESEARCH_BASIC_AGENT_ID) });
    const deps = makeDeps({ search: search.search, user });
    const res = await runWebResearchGated(deps, { query: BASIC_QUERY, explicitWeb: false, intent: "GENERAL_CHAT" });

    expect(res).toEqual({ kind: "skipped", reason: "basic_limit" });
    expect(search.calls).toHaveLength(0);
  });

  it("خطأ عدّاد basic ⇒ fail-open (يبحث عادي)", async () => {
    const search = searchMock([{ title: "A", url: "https://arxiv.org/abs/1", snippet: "s" }]);
    const client = {
      from() {
        throw new Error("db down");
      },
      rpc: () => Promise.resolve({ data: false, error: null }),
    };
    const user = { client: client as unknown as SupabaseClient, rpcCalls: [] as RpcCall[] };
    const deps = makeDeps({ search: search.search, user });
    const res = await runWebResearchGated(deps, { query: BASIC_QUERY, explicitWeb: false, intent: "GENERAL_CHAT" });
    expect(res.kind).toBe("ran");
    expect(search.calls).toHaveLength(1);
  });
});
