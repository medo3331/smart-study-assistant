/**
 * ⚡ لقطة حدود واحدة لكل طلب — تقلّل جولات القاعدة دون تغيير أي قاعدة حدّ.
 *
 * يثبت أن loadRateLimitSnapshot تقرأ ai_credit_ledger مرة واحدة + has_entitlement
 * مرة/مرتين، وأن الفحوص الأربعة تستخدم نفس اللقطة بلا أي استعلام إضافي، مع
 * الحفاظ على fail-closed عند فشل القراءة.
 */
import { describe, expect, it, vi } from "vitest";

import {
  checkAgentRateLimit,
  checkAiRateLimit,
  checkGuestRateLimit,
  checkModelRateLimit,
  loadRateLimitSnapshot,
  type RateLimitSnapshot,
} from "@/lib/ai/rate-limit";

const USER = "33333333-3333-3333-3333-333333333333";
const MODEL = "nvidia/nemotron-3-super-120b-a12b";
const AGENT = "quiz_generator";

function makeSupabase(rows: unknown[], opts?: { ledgerError?: { message: string }; premium?: boolean }) {
  let fromCalls = 0;
  let rpcCalls = 0;
  const builder = {
    select: () => builder,
    eq: () => builder,
    gte: () => builder,
    order: () => builder,
    limit: () => builder,
    then: (resolve: (v: unknown) => void) =>
      resolve({ data: opts?.ledgerError ? null : rows, error: opts?.ledgerError ?? null }),
  };
  const supabase = {
    from: () => {
      fromCalls += 1;
      return builder;
    },
    rpc: async ({ p_kind, p_value }: { p_kind: string; p_value: string }) => {
      rpcCalls += 1;
      const premium = opts?.premium === true && ((p_kind === "plan" && p_value === "premium") || (p_kind === "feature" && p_value === "premium-ai"));
      return { data: premium, error: null };
    },
  };
  return {
    supabase: supabase as unknown as Parameters<typeof loadRateLimitSnapshot>[0],
    get fromCalls() { return fromCalls; },
    get rpcCalls() { return rpcCalls; },
  };
}

function row(minutesAgo: number, meta: Record<string, unknown>) {
  return { created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(), metadata: meta };
}

describe("RateLimitSnapshot — لقطة واحدة للطلب", () => {
  it("يقرأ الدفتر مرة واحدة ويُغني الفحوص الأربعة عن أي استعلام إضافي", async () => {
    const rows = [
      row(10, { kind: "text", model: MODEL, agent: AGENT }),
      row(20, { kind: "text", model: MODEL, agent: AGENT }),
      row(30, { kind: "text" }),
    ];
    const db = makeSupabase(rows);
    const snapshot = await loadRateLimitSnapshot(db.supabase, USER);
    expect(db.fromCalls).toBe(1);
    expect(db.rpcCalls).toBe(2);
    expect(snapshot.premium).toBe(false);
    expect(snapshot.ledgerRows?.length).toBe(3);

    const ai = await checkAiRateLimit(db.supabase, USER, { isVisionOrFile: false, snapshot });
    const model = await checkModelRateLimit(db.supabase, USER, MODEL, snapshot);
    const agent = await checkAgentRateLimit(db.supabase, USER, AGENT, snapshot);
    const guest = await checkGuestRateLimit(db.supabase, USER, snapshot);

    expect(ai.allowed).toBe(true);
    expect((ai as { used: number }).used).toBe(3);
    expect((model as { used: number }).used).toBe(2);
    expect((agent as { used: number }).used).toBe(2);
    expect((guest as { used: number }).used).toBe(3);
    // صفر جولات قاعدة إضافية فوق لقطة التحميل
    expect(db.fromCalls).toBe(1);
    expect(db.rpcCalls).toBe(2);
  });

  it("يحافظ على fail-closed عند فشل قراءة الدفتر", async () => {
    const db = makeSupabase([], { ledgerError: { message: "db down" } });
    const snapshot = await loadRateLimitSnapshot(db.supabase, USER, { checkPremium: false });
    expect(snapshot.ledgerRows).toBeNull();

    const ai = await checkAiRateLimit(db.supabase, USER, { isVisionOrFile: false, snapshot });
    const model = await checkModelRateLimit(db.supabase, USER, MODEL, snapshot);
    const agent = await checkAgentRateLimit(db.supabase, USER, AGENT, snapshot);
    const guest = await checkGuestRateLimit(db.supabase, USER, snapshot);

    for (const res of [ai, model, agent, guest]) {
      expect(res.allowed).toBe(false);
      expect("degraded" in res && res.degraded).toBe(true);
    }
  });

  it("يحترم تجاوز Premium دون قراءة صفوف الدفتر", async () => {
    const db = makeSupabase([], { premium: true });
    const snapshot: RateLimitSnapshot = { premium: true, ledgerRows: null };
    const ai = await checkAiRateLimit(db.supabase, USER, { isVisionOrFile: false, snapshot });
    const model = await checkModelRateLimit(db.supabase, USER, MODEL, snapshot);
    expect(ai.allowed).toBe(true);
    expect(model.allowed).toBe(true);
    expect(db.fromCalls).toBe(0);
  });
});
