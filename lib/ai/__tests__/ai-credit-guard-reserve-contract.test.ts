/**
 * 💳 P0-1 — عقد استجابة `reserve_ai_credit` الحقيقي (اختبار يكشف الخلل الأصلي)
 *
 * الدالة الحية (من pg_get_functiondef على Production):
 *   RETURNS TABLE(success boolean, already_existed boolean, balance integer)
 *   — نقص الرصيد وسقف الحجوزات (10/3h) يرجعان `success=false` **بصمت**.
 *
 * الخلل القديم: الـguard كان يقرأ `.error` فقط ⇒ `error=null` كان يُعد نجاحًا
 * ⇒ مستخدم رصيده 0 يمر مجانًا. هذا الاختبار يثبت الإصلاح: أي استجابة
 * لا تثبت success=true تمنع المتابعة.
 *
 * ⚠️ مافيش نداء شبكي — كل شيء mock.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/ai/rate-limit", () => ({
  checkAiRateLimit: async () => ({ allowed: true, limit: 30, remaining: 29, retryAfter: 0, windowMs: 0 }),
  buildRateLimitBody: () => ({ ok: false, error: "rate limited" }),
  checkModelRateLimit: async () => ({ allowed: true, limit: 30, remaining: 29, retryAfter: 0, windowMs: 0 }),
  buildModelRateLimitBody: () => ({ ok: false, error: "model rate limited" }),
  checkAgentRateLimit: async () => ({ allowed: true, limit: 30, remaining: 29, retryAfter: 0, windowMs: 0 }),
  buildAgentRateLimitBody: () => ({ ok: false, error: "agent rate limited" }),
  checkGuestRateLimit: async () => ({ allowed: true, limit: 5, remaining: 4, retryAfter: 0, windowMs: 0 }),
  buildGuestRateLimitBody: () => ({ ok: false, error: "guest rate limited" }),
  isKnownAgentLimit: () => false,
  isPremiumUser: async () => false,
}));

import { guardAiAccessAndReserve, interpretReserveResult } from "@/lib/ai/ai-credit-guard";

const USER = "user-1";
const GUEST = "guest-1";
const MODEL = "openai/gpt-oss-120b";

type RpcCall = { name: string; args: Record<string, unknown> };

function makeSupabase(reserveResult: unknown, opts: { reserveThrow?: unknown } = {}) {
  const calls: RpcCall[] = [];
  return {
    calls,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args: args ?? {} });
      if (name === "reserve_ai_credit") {
        if (opts.reserveThrow) throw opts.reserveThrow;
        return reserveResult;
      }
      return { data: null, error: null };
    },
  };
}

function okRow(balance = 100, alreadyExisted = false) {
  return { error: null, data: [{ success: true, already_existed: alreadyExisted, balance }] };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("interpretReserveResult — تفسير استجابة الدالة الحية", () => {
  it("success=true ⇒ نجاح", () => {
    const r = interpretReserveResult(okRow(), 1);
    expect(r).toEqual({ ok: true, duplicate: false });
  });

  it("success=false + balance < cost ⇒ insufficient", () => {
    const r = interpretReserveResult({ error: null, data: [{ success: false, already_existed: false, balance: 0 }] }, 1);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.kind).toBe("insufficient");
  });

  it("success=false + balance >= cost ⇒ reserve_rate_limited (سقف 10/3h)", () => {
    const r = interpretReserveResult({ error: null, data: [{ success: false, already_existed: false, balance: 50 }] }, 1);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.kind).toBe("reserve_rate_limited");
  });

  it("success=false بلا balance ⇒ failed (استجابة ناقصة)", () => {
    const r = interpretReserveResult({ error: null, data: [{ success: false }] }, 1);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.kind).toBe("failed");
  });

  it("data فارغ أو مفقود ⇒ failed (error=null ليس دليل نجاح)", () => {
    expect(interpretReserveResult({ error: null, data: [] }, 1).ok).toBe(false);
    expect(interpretReserveResult({ error: null, data: null }, 1).ok).toBe(false);
    expect(interpretReserveResult(null, 1).ok).toBe(false);
    expect(interpretReserveResult({ error: null, data: { reserved: true } }, 1).ok).toBe(false);
  });

  it("شكل قديم: استثناء insufficient نصيًا ⇒ insufficient", () => {
    const r = interpretReserveResult({ error: { message: "reserve_ai_credit: insufficient credits (balance 0, required 1)" }, data: null }, 1);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.kind).toBe("insufficient");
  });

  it("duplicate key (23505) ⇒ نجاح كـ already_existed", () => {
    const r = interpretReserveResult(
      { error: { message: 'duplicate key value violates unique constraint "ai_credit_ledger_user_reason_ref_unique"' }, data: null },
      1,
    );
    expect(r).toEqual({ ok: true, duplicate: true });
  });
});

describe("guardAiAccessAndReserve — مستخدم مسجّل", () => {
  it("✅ success=true + error=null ⇒ يسمح بالمتابعة ويثبّت الميتاداتا", async () => {
    const sb = makeSupabase(okRow(100));
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(true);
    expect(result.ok && result.refId).toBeTruthy();
    expect(sb.calls.filter((c) => c.name === "reserve_ai_credit")).toHaveLength(1);
    expect(sb.calls.some((c) => c.name === "update_ai_ledger_metadata")).toBe(true);
  });

  it("⛔ success=false (رصيد 0) ⇒ 402 INSUFFICIENT_CREDITS والمزود لن يُستدعى (لا ok)", async () => {
    const sb = makeSupabase({ error: null, data: [{ success: false, already_existed: false, balance: 0 }] });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(402);
      const body = await result.response.json();
      expect(body.code).toBe("INSUFFICIENT_CREDITS");
    }
    // لا ميتاداتا ولا إعادة حجز — نداء واحد فقط
    expect(sb.calls.filter((c) => c.name === "reserve_ai_credit")).toHaveLength(1);
    expect(sb.calls.some((c) => c.name === "update_ai_ledger_metadata")).toBe(false);
  });

  it("⛔ success=false (رصيد كافٍ ⇒ سقف الحجوزات) ⇒ 429 AI_RESERVE_RATE_LIMIT", async () => {
    const sb = makeSupabase({ error: null, data: [{ success: false, already_existed: false, balance: 50 }] });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      const body = await result.response.json();
      expect(body.code).toBe("AI_RESERVE_RATE_LIMIT");
      expect(String(body.error)).not.toContain("ledger");
    }
  });

  it("⛔ خطأ RPC (غير duplicate) ⇒ 500 RESERVE_FAILED", async () => {
    const sb = makeSupabase({ error: { message: "connection reset" }, data: null });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(500);
      const body = await result.response.json();
      expect(body.code).toBe("RESERVE_FAILED");
    }
  });

  it("⛔ استجابة غير متوقعة (شكل قديم {reserved:true}) ⇒ 500 — لا يُعتبر نجاحًا", async () => {
    const sb = makeSupabase({ reserved: true, already_existed: false, new_balance: 99 });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(500);
  });

  it("⛔ استجابة فارغة ⇒ 500", async () => {
    const sb = makeSupabase({ error: null, data: [] });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(500);
  });

  it("✅ already_existed=true ⇒ يسمح بالمتابعة بلا خصم إضافي (نداء واحد)", async () => {
    const sb = makeSupabase(okRow(100, true));
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: "op:1" });
    expect(result.ok).toBe(true);
    expect(sb.calls.filter((c) => c.name === "reserve_ai_credit")).toHaveLength(1);
  });

  it("✅ duplicate key استثناءً ⇒ يسمح بالمتابعة (idempotency)", async () => {
    const sb = makeSupabase({ error: { message: 'duplicate key value violates unique constraint "ai_credit_ledger_user_reason_ref_unique"' }, data: null });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: "op:1" });
    expect(result.ok).toBe(true);
  });

  it("⛔ شكل قديم: استثناء insufficient ⇒ 402", async () => {
    const sb = makeSupabase({ error: { message: "reserve_ai_credit: insufficient credits (balance 0, required 1)" }, data: null });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(402);
  });

  it("⛔ الرمي الاستثنائي من الـRPC ⇒ 500 RESERVE_FAILED", async () => {
    const sb = makeSupabase(null, { reserveThrow: new Error("network down") });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(500);
  });

  it("💸 التكلفة تُمرَّر p_amount (تسعير موثق، لا افتراضي)", async () => {
    const sb = makeSupabase(okRow());
    await guardAiAccessAndReserve(sb as never, USER, MODEL, { cost: 2 });
    const call = sb.calls.find((c) => c.name === "reserve_ai_credit");
    expect((call!.args as { p_amount: number }).p_amount).toBe(2);
  });
});

describe("guardAiAccessAndReserve — زائر (anonymous)", () => {
  it("⛔ success=false (رصيد 0) ⇒ 429 GUEST_RATE_LIMIT بلا تفاصيل داخلية", async () => {
    const sb = makeSupabase({ error: null, data: [{ success: false, already_existed: false, balance: 0 }] });
    const result = await guardAiAccessAndReserve(sb as never, GUEST, MODEL, { isAnonymous: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      const body = await result.response.json();
      expect(body.code).toBe("GUEST_RATE_LIMIT");
    }
    expect(sb.calls.filter((c) => c.name === "reserve_ai_credit")).toHaveLength(1);
  });

  it("⛔ سقف الحجوزات للزائر ⇒ 429 GUEST_RATE_LIMIT أيضًا", async () => {
    const sb = makeSupabase({ error: null, data: [{ success: false, already_existed: false, balance: 50 }] });
    const result = await guardAiAccessAndReserve(sb as never, GUEST, MODEL, { isAnonymous: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(429);
      const body = await result.response.json();
      expect(body.code).toBe("GUEST_RATE_LIMIT");
    }
  });

  it("✅ success=true للزائر ⇒ يسمح (حجز التتبع)", async () => {
    const sb = makeSupabase(okRow(10));
    const result = await guardAiAccessAndReserve(sb as never, GUEST, MODEL, { isAnonymous: true });
    expect(result.ok).toBe(true);
  });

  it("⛔ فشل RPC للزائر ⇒ 500 RESERVE_FAILED", async () => {
    const sb = makeSupabase({ error: { message: "connection reset" }, data: null });
    const result = await guardAiAccessAndReserve(sb as never, GUEST, MODEL, { isAnonymous: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(500);
      const body = await result.response.json();
      expect(body.code).toBe("RESERVE_FAILED");
    }
  });
});
