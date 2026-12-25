/**
 * 💳 Task 2 — Reservation Idempotency & Refund Integrity
 *
 * يعتمد على توقيعات الدوال الحية (قراءة فقط من pg_proc):
 * - reserve_ai_credit(p_user_id, p_ref_id, p_amount, p_kind, p_model, p_agent, p_source)
 *   → TABLE(success boolean, already_existed boolean, balance int)
 *   مرجع مكرر ⇒ success=true + already_existed=true من داخل الدالة (بلا خصم تاني).
 * - refund_ai_credit(p_user_id, p_ref_id)
 *   → TABLE(refunded, already_refunded, balance)
 *   بلا حجز مقابل ⇒ refunded=false (لا refund بلا حجز). Refund مكرر ⇒
 *   already_refunded=true بلا صف ثانٍ في الـledger.
 *
 * Duplicate لا يعني نجاحًا إلا عند إثبات الحجز الأصلي: إما already_existed=true
 * من الدالة، أو duplicate-key error (فهرس فريد يثبت وجود الصف الأصلي).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { guardAiAccessAndReserve, refundAiCreditIfNeeded, interpretReserveResult } from "@/lib/ai/ai-credit-guard";

const USER = "11111111-1111-1111-1111-111111111111";
const MODEL = "openai/gpt-oss-120b";
const REF = "ai_req:concurrent-test-ref";

type RpcCall = { name: string; args: Record<string, unknown> };

/**
 * supabase mock يفصل دوال rpc مع سجل نداءات ومبرمج لكل دالة.
 */
function makeRpcSupabase(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const calls: RpcCall[] = [];
  return {
    calls,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      const h = handlers[name];
      if (!h) return { data: null, error: { message: `unexpected rpc ${name}` } };
      return h(args);
    },
    from: () => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.eq = chain;
      builder.order = chain;
      builder.limit = chain;
      builder.maybeSingle = async () => ({ data: null, error: null });
      return builder;
    },
  };
}

const okReserve = (balance = 100) => ({ data: [{ success: true, already_existed: false, balance }], error: null });
const dupReserve = (balance = 100) => ({ data: [{ success: true, already_existed: true, balance }], error: null });
const noReserve = (balance = 0) => ({ data: [{ success: false, already_existed: false, balance }], error: null });

const reserveArgsOf = (calls: RpcCall[]) => calls.filter((c) => c.name === "reserve_ai_credit");
const refundArgsOf = (calls: RpcCall[]) => calls.filter((c) => c.name === "refund_ai_credit");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Task 2 — interpretReserveResult (duplicate shapes)", () => {
  it("duplicate-key error (سباق تزامن) ⇒ ok + duplicate — الفهرس الفريد يثبت الحجز الأصلي", () => {
    const res = interpretReserveResult(
      { error: { message: 'duplicate key value violates unique constraint "ai_credit_ledger_user_reason_ref_unique"' } },
      1,
    );
    expect(res.ok).toBe(true);
    expect((res as { duplicate?: boolean }).duplicate).toBe(true);
  });

  it("already_existed=true (الشكل الحي) ⇒ ok — بلا خصم إضافي", () => {
    const res = interpretReserveResult(dupReserve(9), 1);
    expect(res.ok).toBe(true);
  });

  it("already_existed=true مع success=false مستحيل — success=false يبقى رفضًا", () => {
    // لو الدالة رفضت (insufficient) فلا حجز أصلي ⇒ لا يفتح باب المكرر
    const res = interpretReserveResult({ data: [{ success: false, already_existed: true, balance: 0 }], error: null }, 1);
    expect(res.ok).toBe(false);
  });
});

describe("Task 2 — guardAiAccessAndReserve: duplicate/reserve/refund", () => {
  it("✅ مرجعان متطابقان (نفس opts.refId) ⇒ ok في الاثنين بنفس refId وrefund لا يُستدعى", async () => {
    let n = 0;
    const sb = makeRpcSupabase({
      reserve_ai_credit: () => (n++ === 0 ? okReserve(9) : dupReserve(9)),
      refund_ai_credit: () => ({ data: [{ refunded: true, already_refunded: false, balance: 9 }], error: null }),
    });

    const a = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF });
    const b = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF });

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    const reserves = reserveArgsOf(sb.calls);
    expect(reserves).toHaveLength(2);
    // نفس المرجع في النداءين ⇒ أثر ledger واحد على مستوى القاعدة
    expect(reserves[0].args.p_ref_id).toBe(REF);
    expect(reserves[1].args.p_ref_id).toBe(REF);
    // النداء الثاني استُقبل بـalready_existed (بلا خصم تاني في الدالة الحية)
    expect(refundArgsOf(sb.calls)).toHaveLength(0);
  });

  it("✅ نداءان متزامنان بنفس المرجع ⇒ كلاهما ok وrefund لا يُستدعى (الـDB يفصل التسلسل)", async () => {
    const sb = makeRpcSupabase({
      // الـDB الحقيقي يسلسل العمليتين — الثانية ترى الحجز الأول (already_existed)
      reserve_ai_credit: () => dupReserve(9),
      refund_ai_credit: () => ({ data: [{ refunded: true, already_refunded: false, balance: 9 }], error: null }),
    });

    const [a, b] = await Promise.all([
      guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF }),
      guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF }),
    ]);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    for (const r of reserveArgsOf(sb.calls)) expect(r.args.p_ref_id).toBe(REF);
    expect(refundArgsOf(sb.calls)).toHaveLength(0);
  });

  it("⛔ فشل الحجز (رصيد 0) مرتين بنفس المرجع ⇒ 402 في الاثنين والمزود والrefund لا يُستدعيان", async () => {
    const sb = makeRpcSupabase({
      reserve_ai_credit: () => noReserve(0),
      refund_ai_credit: () => ({ data: [{ refunded: true, already_refunded: false, balance: 0 }], error: null }),
    });

    const a = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF });
    const b = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF });

    for (const r of [a, b]) {
      expect(r.ok).toBe(false);
      if (r.ok) expect.unreachable("يجب أن يفشل الحجز");
      expect((await r.response?.json())?.code).toBe("INSUFFICIENT_CREDITS");
    }
    // فشل الحجز ⇒ لا refund لحجز لم يحدث (DB أيضًا يرفض، لكن الـguard لا يصل أصلًا)
    expect(refundArgsOf(sb.calls)).toHaveLength(0);
  });

  it("⛔ فشل الحجز ⇒ refundAiCreditIfNeeded غير مستدعاة من الـguard (لا refund بلا حجز)", async () => {
    const sb = makeRpcSupabase({ reserve_ai_credit: () => noReserve(0) });
    await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF });
    expect(refundArgsOf(sb.calls)).toHaveLength(0);
  });
});

describe("Task 2 — refundAiCreditIfNeeded (عقد الدالة الحية)", () => {
  it("✅ فشل المزود بعد حجز ناجح ⇒ refund مرة واحدة بنفس المرجع", async () => {
    const sb = makeRpcSupabase({
      refund_ai_credit: () => ({ data: [{ refunded: true, already_refunded: false, balance: 9 }], error: null }),
    });
    await refundAiCreditIfNeeded(sb as never, USER, REF);
    const refunds = refundArgsOf(sb.calls);
    expect(refunds).toHaveLength(1);
    expect(refunds[0].args.p_user_id).toBe(USER);
    expect(refunds[0].args.p_ref_id).toBe(REF);
  });

  it("✅ refund مكرر (already_refunded=true من الـDB) ⇒ لا يرمي ولا صف ثانٍ في الـledger", async () => {
    const refundRows: Array<{ refunded: boolean; already_refunded: boolean; balance: number }> = [];
    const sb = makeRpcSupabase({
      refund_ai_credit: () => {
        // نمذجة القاعدة: أول نداء refund حقيقي، التالي already_refunded
        const already = refundRows.length > 0;
        const row = { refunded: true, already_refunded: already, balance: 9 };
        refundRows.push(row);
        return { data: [row], error: null };
      },
    });

    await refundAiCreditIfNeeded(sb as never, USER, REF);
    await expect(refundAiCreditIfNeeded(sb as never, USER, REF)).resolves.toBeUndefined();
    // الـDB هو من يمنع التكرار — الـwrapper يتسامح مع already_refunded
    expect(refundRows[1].already_refunded).toBe(true);
  });

  it("✅ refund بلا حجز مقابل (refunded=false من الدالة) ⇒ لا يرمي — أثر صفري", async () => {
    const sb = makeRpcSupabase({
      refund_ai_credit: () => ({ data: [{ refunded: false, already_refunded: false, balance: 0 }], error: null }),
    });
    await expect(refundAiCreditIfNeeded(sb as never, USER, "ai_req:never-reserved")).resolves.toBeUndefined();
  });

  it("🧨 timeout/خطأ في نداء refund ⇒ يُسجَّل ولا يرمي (لا يكسر رد الـAPI)", async () => {
    const sb = makeRpcSupabase({
      refund_ai_credit: () => {
        throw new Error("statement timeout");
      },
    });
    await expect(refundAiCreditIfNeeded(sb as never, USER, REF)).resolves.toBeUndefined();
  });

  it("🧨 timeout بعد نجاح المزود مع فشل تحديث الميتاداتا ⇒ الحجز يبقى صحيحًا والـguard يعيد ok", async () => {
    const sb = makeRpcSupabase({
      reserve_ai_credit: () => okReserve(9),
      update_ai_ledger_metadata: () => {
        throw new Error("metadata update timeout");
      },
    });
    const result = await guardAiAccessAndReserve(sb as never, USER, MODEL, { refId: REF });
    // فشل الميتاداتا best-effort — الحجز صحيح والعملية تكمل
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.refId).toBe(REF);
    // ومحدش استدعى refund خطأً
    expect(refundArgsOf(sb.calls)).toHaveLength(0);
  });
});
