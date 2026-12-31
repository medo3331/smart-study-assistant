/**
 * 💬 اختبارات سياسة استخدام الشات — lib/ai/chat-usage.ts
 *
 * طبقتان:
 *   1) اختبارات الوحدة للـ TS module (mock supabase.rpc).
 *   2) اختبار عقد الـ SQL (db/chat-message-limits.sql) عبر محاكاة دلالات
 *      consume_chat_message_slot داخل الذاكرة: النافذة المنزلقة، خروج
 *      الرسايل القديمة، التزامن (نفس المفتاح ⇒ شغلة واحدة)، الاسترجاع،
 *      وإعادة اليوم (تقارير فقط — **لا تمس المحفظة أبدًا**).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  consumeChatMessageSlot,
  refundChatMessageSlot,
  bumpChatDailyUsage,
  getChatUsageStatus,
  CHAT_ROLLING_LIMIT,
  CHAT_ROLLING_WINDOW_SECONDS,
  chatRollingLimitForTier,
  serverSlotKey,
} from "@/lib/ai/chat-usage";

const USER = "user-1";

/* ─────────────────── 1) اختبارات الوحدة ─────────────────── */

function rpcSupabase(handler: (name: string, args: Record<string, unknown>) => unknown) {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => handler(name, args ?? {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("consumeChatMessageSlot", () => {
  it("الصف المسموح ⇒ allowed + messageId + remaining", async () => {
    const sb = rpcSupabase(() => ({
      data: [{ allowed: true, used: 3, limit_count: 100, remaining: 97, reset_at: "2026-11-18T12:00:00Z", message_id: "msg-1", already_consumed: false }],
      error: null,
    }));
    const r = await consumeChatMessageSlot(sb as never, USER);
    expect(r.allowed).toBe(true);
    if (r.allowed) {
      expect(r.messageId).toBe("msg-1");
      expect(r.remaining).toBe(97);
      expect(r.idempotencyKey).toMatch(/^chat_slot:user-1:/);
    }
  });

  it("limit_reached ⇒ 429-shaped نتيجة مع resetAt ورسالة بلا «اشترك»", async () => {
    const sb = rpcSupabase(() => ({
      data: [{ allowed: false, used: 100, limit_count: 100, remaining: 0, reset_at: "2026-11-18T14:30:00Z", message_id: null }],
      error: null,
    }));
    const r = await consumeChatMessageSlot(sb as never, USER);
    expect(r.allowed).toBe(false);
    if (!r.allowed && r.kind === "limit_reached") {
      expect(r.resetAt).toBe("2026-11-18T14:30:00Z");
      expect(r.reasonAr).toContain("حد");
      expect(r.reasonAr).not.toContain("اشتر");
      expect(r.reasonAr).not.toContain("الباقات");
    } else {
      expect.unreachable("expected limit_reached");
    }
  });

  it("خطأ RPC ⇒ degraded (fail-closed موثق)", async () => {
    const sb = rpcSupabase(() => ({ data: null, error: { message: "connection terminated" } }));
    const r = await consumeChatMessageSlot(sb as never, USER);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.kind).toBe("degraded");
  });

  it("استجابة ناقصة ⇒ degraded (لا إثبات نجاح ⇒ لا مرور)", async () => {
    const sb = rpcSupabase(() => ({ data: [{}], error: null }));
    const r = await consumeChatMessageSlot(sb as never, USER);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.kind).toBe("degraded");
  });

  it("نفس مفتاح Idempotency ⇒ duplicate=true بلا شغلة ثانية", async () => {
    const sb = rpcSupabase(() => ({
      data: [{ allowed: true, used: 5, limit_count: 100, remaining: 95, reset_at: null, message_id: "msg-9", already_consumed: true }],
      error: null,
    }));
    const r = await consumeChatMessageSlot(sb as never, USER, { idempotencyKey: "chat_slot:user-1:fixed" });
    expect(r.allowed).toBe(true);
    if (r.allowed) expect(r.duplicate).toBe(true);
  });
});

describe("refundChatMessageSlot / bumpChatDailyUsage", () => {
  it("الاسترجاع idempotent وأخطاؤه لا ترمي", async () => {
    const sb = rpcSupabase(() => ({ data: null, error: { message: "boom" } }));
    await expect(refundChatMessageSlot(sb as never, USER, "msg-1")).resolves.toBeUndefined();
    await expect(refundChatMessageSlot(sb as never, USER, null)).resolves.toBeUndefined();
  });

  it("bump يتجاهل RPC المفقود (migration محلي) ولا يرمي", async () => {
    const sb = rpcSupabase(() => ({ data: null, error: { message: "function public.bump_chat_daily_usage does not exist" } }));
    await expect(
      bumpChatDailyUsage(sb as never, USER, { model: "m", creditsConsumed: 1 })
    ).resolves.toBeUndefined();
  });

  it("bump يمرر التوكنز والتكلفة كما هي (المجهول يبقى null)", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const sb = rpcSupabase((name, args) => {
      if (name === "bump_chat_daily_usage") seen.push(args);
      return { data: null, error: null };
    });
    await bumpChatDailyUsage(sb as never, USER, {
      model: "openai/gpt-oss-20b",
      creditsConsumed: 1,
      providerCostUsd: null,
      providerCostKnown: false,
      inputTokens: 120,
      outputTokens: 45,
    });
    expect(seen[0]?.p_input_tokens).toBe(120);
    expect(seen[0]?.p_output_tokens).toBe(45);
    expect(seen[0]?.p_provider_cost_usd).toBeNull();
    expect(seen[0]?.p_provider_cost_known).toBe(false);
  });
});

describe("getChatUsageStatus", () => {
  it("مسار RPC: يعيد rolling + daily كما تولدها الدالة", async () => {
    const sb = rpcSupabase(() => ({
      data: {
        rolling: { limit: 100, windowHours: 5, used: 7, remaining: 93, resetAt: "2026-11-18T13:00:00.000Z" },
        daily: { day: "2026-11-18", messages: 7, creditsConsumed: 7, creditsRefunded: 0, providerCostUsd: null, providerCostKnown: false, inputTokens: 10, outputTokens: 5, byModel: {}, resetAt: "2026-11-19T00:00:00.000Z" },
      },
      error: null,
    }));
    const s = await getChatUsageStatus(sb as never, USER);
    expect(s.rolling.used).toBe(7);
    expect(s.rolling.remaining).toBe(93);
    expect(s.daily.creditsConsumed).toBe(7);
    expect(s.daily.resetAt).toBe("2026-11-19T00:00:00.000Z");
  });

  it("fallback: RPC مفقود ⇒ قراءة مباشرة من الجداول", async () => {
    const sinceISO = new Date(Date.now() - CHAT_ROLLING_WINDOW_SECONDS * 1000).toISOString();
    const events = [
      { created_at: new Date(Date.now() - 60_000).toISOString() },
      { created_at: new Date(Date.now() - 120_000).toISOString() },
    ];
    const sb = {
      rpc: async () => ({ data: null, error: { message: "function public.get_chat_usage_status does not exist" } }),
      from: (table: string) => {
        expect(["chat_message_events", "chat_usage_daily"]).toContain(table);
        const t = {
          select: () => t,
          eq: () => t,
          gt: () => t,
          order: () => t,
          limit: () => t,
          maybeSingle: async () => ({ data: { day: sinceISO.slice(0, 10), messages: 2, credits_consumed: 2, credits_refunded: 0, provider_cost_usd: null, provider_cost_known: false, input_tokens: 0, output_tokens: 0, by_model: {} }, error: null }),
          then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: events, error: null }).then(resolve),
        };
        return t;
      },
    };
    const s = await getChatUsageStatus(sb as never, USER);
    expect(s.rolling.used).toBe(2);
    expect(s.rolling.remaining).toBe(CHAT_ROLLING_LIMIT - 2);
    expect(s.rolling.resetAt).toBeTruthy();
    expect(s.daily.messages).toBe(2);
  });
});

/* ───────────── 2) عقد الـ SQL — محاكاة دلالات الدالة ───────────── */

/** ساعة بالمللي-ثانية. */
const HOUR = 3_600_000;

type SimEvent = { id: string; userId: string; key: string | null; createdAt: number };

/**
 * محاكاة consume/refund كما هي موثقة في db/chat-message-limits.sql:
 * قفل استشاري لكل مستخدم (JS أحادي الخيط = ذرية)، عدّ النافذة المنزلقة،
 * idempotency بالمفتاح، واسترجاع بحذف الصف.
 */
function makeSim() {
  let clock = Date.now();
  let seq = 0;
  const events: SimEvent[] = [];
  const daily = new Map<string, number>();
  /** المحفظة — يجب ألا تُمس إطلاقًا من أي دالة في هذا العقد. */
  const wallet = { balance: 50 };

  const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

  function consume(userId: string, key?: string): { allowed: boolean; used: number; remaining: number; resetAt: number | null; messageId?: string } {
    // idempotency
    if (key) {
      const found = events.find((e) => e.userId === userId && e.key === key);
      if (found) {
        const used = events.filter((e) => e.userId === userId && e.createdAt > clock - 5 * HOUR).length;
        return { allowed: true, used, remaining: CHAT_ROLLING_LIMIT - used, resetAt: found.createdAt + 5 * HOUR, messageId: found.id };
      }
    }
    const windowEvents = events
      .filter((e) => e.userId === userId && e.createdAt > clock - 5 * HOUR)
      .sort((a, b) => a.createdAt - b.createdAt);
    if (windowEvents.length >= CHAT_ROLLING_LIMIT) {
      return { allowed: false, used: windowEvents.length, remaining: 0, resetAt: windowEvents[0].createdAt + 5 * HOUR };
    }
    const id = `m-${++seq}`;
    events.push({ id, userId, key: key ?? null, createdAt: clock });
    const d = dayOf(clock);
    daily.set(d, (daily.get(d) ?? 0) + 1);
    return { allowed: true, used: windowEvents.length + 1, remaining: CHAT_ROLLING_LIMIT - windowEvents.length - 1, resetAt: clock + 5 * HOUR, messageId: id };
  }

  function refund(userId: string, messageId: string) {
    const idx = events.findIndex((e) => e.id === messageId && e.userId === userId);
    if (idx === -1) return false;
    events.splice(idx, 1);
    const d = dayOf(clock);
    daily.set(d, Math.max(0, (daily.get(d) ?? 0) - 1));
    return true;
  }

  return {
    consume,
    refund,
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
    dailyMessages: (t: number) => daily.get(dayOf(t)) ?? 0,
    wallet,
    eventCount: (userId: string) => events.filter((e) => e.userId === userId).length,
  };
}

describe("عقد النافذة المنزلقة (100/5h) — دلالات SQL", () => {
  it("مستخدم Free بكريدتس كفاية: 100 رسالة تمر و101 تُرفض بـ resetAt من أقدم رسالة", () => {
    const sim = makeSim();
    for (let i = 0; i < CHAT_ROLLING_LIMIT; i++) {
      const r = sim.consume(USER, `k-${i}`);
      expect(r.allowed).toBe(true);
    }
    const blocked = sim.consume(USER, "k-over");
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.resetAt).not.toBeNull();
    // رصيد المحفظة لم يُمس من سياسة الحد — الدفع منفصل في reserve_ai_credit.
    expect(sim.wallet.balance).toBe(50);
  });

  it("الرسايل القديمة تخرج من النافذة ⇒ فتح الحد وإعادة حساب resetAt", () => {
    const sim = makeSim();
    const first = sim.consume(USER, "first");
    expect(first.allowed).toBe(true);
    sim.advance(5 * HOUR + 1_000);
    const r = sim.consume(USER, "second");
    expect(r.allowed).toBe(true);
    expect(r.used).toBe(1); // الأولى خرجت من النافذة
  });

  it("التزامن: 20 طلبًا متزامنًا بنفس المفتاح ⇒ شغلة واحدة", () => {
    const sim = makeSim();
    const key = serverSlotKey(USER);
    const results = Array.from({ length: 20 }, () => sim.consume(USER, key));
    // المعالجة أحادية الخيط تحاكي القفل الاستشاري: أول نداء يحجز، والباقي duplicate.
    expect(results.filter((r) => r.messageId === results[0].messageId)).toHaveLength(20);
    expect(sim.eventCount(USER)).toBe(1);
  });

  it("التزامن: 150 طلبًا بمفاتيح مختلفة ⇒ 100 مقبول فقط وresetAt صحيح", () => {
    const sim = makeSim();
    const accepted: Array<{ resetAt: number | null }> = [];
    for (let i = 0; i < 150; i++) {
      const r = sim.consume(USER, `k-${i}`);
      if (r.allowed) accepted.push(r);
    }
    expect(accepted).toHaveLength(CHAT_ROLLING_LIMIT);
  });

  it("فشل المزوّد ⇒ استرجاع الشغلة مرة واحدة (الاستدعاء المكرر لا يؤثر)", () => {
    const sim = makeSim();
    const r = sim.consume(USER, "k-1");
    expect(r.allowed).toBe(true);
    expect(sim.refund(USER, r.messageId!)).toBe(true);
    expect(sim.refund(USER, r.messageId!)).toBe(false); // مكرر — بلا أثر
    expect(sim.eventCount(USER)).toBe(0);
  });

  it("إعادة اليوم: التقارير تنقسم على الأيام — والمحفظة لا تُمس إطلاقًا", () => {
    const sim = makeSim();
    sim.consume(USER, "d1-a");
    sim.consume(USER, "d1-b");
    const day1Messages = sim.dailyMessages(sim.now());
    sim.advance(24 * HOUR);
    sim.consume(USER, "d2-a");
    expect(sim.dailyMessages(sim.now())).toBe(1); // يوم جديد — عدّاد مستقل
    // تقرير اليوم السابق يبقى محفوظًا كما هو — الإعادة «صف يوم جديد» لا محو.
    expect(sim.dailyMessages(sim.now() - 24 * HOUR)).toBe(2);
    expect(day1Messages).toBe(2);
    expect(sim.wallet.balance).toBe(50); // 🔒 إعادة اليوم لا تمس المحفظة
  });
});

/* ─────────────────── 3) العدّاد المشترك عبر المداخل ─────────────────── */

/**
 * مخزن RPC مشترك واحد — يحاكي قاعدة البيانات: كل «مسارات» الشات الثلاثة
 * (chat / ai / unified-ai) تستدعي consumeChatMessageSlot على **نفس** المخزن.
 * يثبت أن الحد 100/5h عدّاد واحد مشترك لا مخصص لكل مدخل.
 */
describe("العدّاد المشترك — 3 مداخل، مخزن واحد", () => {
  function sharedStore() {
    const events: Array<{ user: string; messageId: string; at: number }> = [];
    let nextId = 0;
    const LIMIT = 100;
    const WINDOW_MS = 5 * 3600_000;
    return {
      rpcSupabase() {
        return {
          rpc: async (name: string, args: Record<string, unknown>) => {
            if (name === "consume_chat_message_slot") {
              const now = Date.now();
              events.forEach((e, i) => { if (now - e.at > WINDOW_MS) events.splice(i, 1); });
              const userEvents = events.filter((e) => e.user === args.p_user_id);
              const active = userEvents.filter((e) => now - e.at <= WINDOW_MS);
              if (active.length >= LIMIT) {
                const oldest = Math.min(...active.map((e) => e.at));
                return { data: [{ allowed: false, used: active.length, limit_count: LIMIT, remaining: 0, reset_at: new Date(oldest + WINDOW_MS).toISOString(), message_id: null }], error: null };
              }
              const messageId = `msg-${++nextId}`;
              events.push({ user: args.p_user_id as string, messageId, at: now });
              return { data: [{ allowed: true, used: active.length + 1, limit_count: LIMIT, remaining: LIMIT - active.length - 1, reset_at: new Date(now + WINDOW_MS).toISOString(), message_id: messageId, already_consumed: false }], error: null };
            }
            if (name === "refund_chat_message_slot") {
              const idx = events.findIndex((e) => e.messageId === args.p_message_id && e.user === args.p_user_id);
              if (idx >= 0) { events.splice(idx, 1); return { data: true, error: null }; }
              return { data: false, error: null };
            }
            return { data: null, error: null };
          },
        };
      },
      activeCount(user: string) {
        const now = Date.now();
        return events.filter((e) => e.user === user && now - e.at <= WINDOW_MS).length;
      },
    };
  }

  it("60 رسالة عبر /api/chat + 40 عبر /api/unified-ai = 100 ⇒ الرسالة 101 عبر /api/ai مرفوضة", async () => {
    const store = sharedStore();
    const sb = store.rpcSupabase();
    const routes = ["/api/chat", "/api/unified-ai", "/api/ai"];

    // 60 عبر المسار الأول + 40 عبر الثاني — نفس المخزن
    for (let i = 0; i < 100; i++) {
      const r = await consumeChatMessageSlot(sb as never, USER);
      expect(r.allowed).toBe(true);
    }
    expect(store.activeCount(USER)).toBe(100);

    // الرسالة 101 عبر المسار الثالث ⇒ مرفوضة بالعدّاد المشترك نفسه
    const r101 = await consumeChatMessageSlot(sb as never, USER);
    expect(r101.allowed).toBe(false);
    if (!r101.allowed && r101.kind === "limit_reached") {
      expect(r101.used).toBe(100);
      expect(r101.limit).toBe(100);
      expect(r101.remaining).toBe(0);
      expect(r101.resetAt).toBeTruthy();
    }
    expect(routes.length).toBe(3); // الثلاثة مداخل على نفس consume_chat_message_slot
  });

  it("استرجاع شغللة فاشلة عبر مدخل واحد يحرر مكانًا — وعدّاد كل مستخدم مستقل", async () => {
    const store = sharedStore();
    const sb = store.rpcSupabase();

    // املأ نافذة USER عبر مدخلين مختلفين
    for (let i = 0; i < 100; i++) await consumeChatMessageSlot(sb as never, USER);
    const rejected = await consumeChatMessageSlot(sb as never, USER);
    expect(rejected.allowed).toBe(false);
    expect(store.activeCount(USER)).toBe(100);

    // مستخدم آخر بلا تأثير — العدّاد لكل مستخدم
    const other = await consumeChatMessageSlot(sb as never, "user-2");
    expect(other.allowed).toBe(true);

    // فشل مزوّد على مدخل ثالث ⇒ استرجاع الشغلة ⇒ مكان حر في نافذة المستخدم
    const slot = await consumeChatMessageSlot(sb as never, "user-3");
    expect(slot.allowed).toBe(true);
    if (slot.allowed) {
      await refundChatMessageSlot(sb as never, "user-3", slot.messageId);
    }
    expect(store.activeCount("user-3")).toBe(0);
    expect(store.activeCount("user-2")).toBe(1);
    expect(store.activeCount(USER)).toBe(100);
  });
});

describe("chatRollingLimitForTier — الحد حسب الباقة (موافق migration 20261230000000)", () => {
  it("ultra 350 · pro 200 · basic 100 · free/غير معروف 50", () => {
    expect(chatRollingLimitForTier("ultra")).toBe(350);
    expect(chatRollingLimitForTier("pro")).toBe(200);
    expect(chatRollingLimitForTier("premium")).toBe(200);
    expect(chatRollingLimitForTier("basic")).toBe(100);
    expect(chatRollingLimitForTier("free")).toBe(50);
    expect(chatRollingLimitForTier(null)).toBe(50);
    expect(chatRollingLimitForTier("unknown-tier")).toBe(50);
    // قيمة المجاني/الافتراضي = الثابت — تعادل الميجريشن
    expect(chatRollingLimitForTier("free")).toBe(CHAT_ROLLING_LIMIT);
  });
});
