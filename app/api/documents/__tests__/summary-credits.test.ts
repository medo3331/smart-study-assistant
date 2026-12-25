/**
 * 💳 اختبارات تكامل Credits مع مسار تلخيص المستند
 * — app/api/documents/[id]/summary/route.ts
 *
 * يثبت العقد الفعلي:
 *   1) نجاح التلخيص ⇒ حجز دون استرجاع (التسوية بالحجز — نفس نمط diagram).
 *   2) فشل المزوّد ⇒ استرجاع الحجز + 502.
 *   3) رصيد غير كافٍ ⇒ استجابة الحارس وعدم استدعاء المزوّد إطلاقًا.
 *   4) refId ثابت لعملية (مستند × طالب) ⇒ idempotency حسب عقد reserve_ai_credit.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

/* ── mocks ── */
const mocks = vi.hoisted(() => ({
  guard: { ok: true as boolean, refId: "ref-1" },
  guardCalls: [] as Array<Record<string, unknown>>,
  refundCalls: [] as Array<[string, string]>,
  groqCalls: [] as string[],
  groqFails: false,
  sb: null as unknown,
}));

vi.mock("@/lib/api-guard", () => ({
  requireUser: async () => ({
    user: { id: "user-1" },
    supabase: mocks.sb,
    response: null,
  }),
  checkRateLimit: async () => null,
}));

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: async (
    _sb: unknown,
    userId: string,
    _model: string,
    opts?: { cost?: number; refId?: string },
  ) => {
    mocks.guardCalls.push({ userId, cost: opts?.cost, refId: opts?.refId });
    if (!mocks.guard.ok) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({ ok: false, error: "رصيدك غير كافٍ." }),
          { status: 402, headers: { "Content-Type": "application/json" } },
        ),
      };
    }
    // الحارس الحقيقي يرجّع مرجع العملية نفسه (idempotency key)
    return { ok: true, refId: opts?.refId ?? "ref-1" };
  },
  refundAiCreditIfNeeded: async (_sb: unknown, userId: string, refId: string) => {
    mocks.refundCalls.push([userId, refId]);
  },
}));

vi.mock("@/lib/unified-ai/unified-ai", () => ({
  callGroqWithModel: async (prompt: string) => {
    mocks.groqCalls.push(prompt);
    if (mocks.groqFails) return { ok: false, error: "provider down" };
    return { ok: true, content: "ملخص يشير إلى صفحة 1 وصفحة 2", model: "test" };
  },
}));

import { POST } from "@/app/api/documents/[id]/summary/route";

/** Supabase mock: مستند بصفحتين مقروءتين (شبكة استعلامات getDocumentUnits). */
function makeSupabase() {
  const b = (result: unknown) => {
    const t = {
      select: () => t,
      eq: () => t,
      update: () => ({ eq: () => ({ error: null }) }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
    };
    return t;
  };
  return {
    from: (table: string) => {
      if (table === "documents") {
        return {
          ...b({ data: null, error: null }),
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { page_count: 2, unread_pages: [] },
                  error: null,
                }),
              }),
            }),
          }),
          update: () => ({ eq: () => ({ error: null }) }),
        };
      }
      // knowledge_base — select eq eq order
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: async () => ({
                data: [
                  { source_page: "1", content: "محتوى الصفحة الأولى عن TCP والشبكات بتفصيل كافٍ للاختبار" },
                  { source_page: "2", content: "محتوى الصفحة الثانية عن subnet وعناوين الشبكة بتفصيل كافٍ للاختبار" },
                ],
                error: null,
              }),
            }),
          }),
        }),
      };
    },
  } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

function makeRequest() {
  return new Request("http://localhost/api/documents/doc-1/summary", { method: "POST" });
}

beforeEach(() => {
  mocks.guard = { ok: true, refId: "ref-1" };
  mocks.guardCalls.length = 0;
  mocks.refundCalls.length = 0;
  mocks.groqCalls.length = 0;
  mocks.groqFails = false;
  mocks.sb = makeSupabase();
});

describe("POST /api/documents/[id]/summary — عقود Credits", () => {
  it("نجاح التلخيص ⇒ حجز دون استرجاع، وبالسعر من CREDIT_COSTS.summarize (=1)", async () => {
    const res = await POST(makeRequest(), { params: Promise.resolve({ id: "doc-1" }) });
    expect(res.status).toBe(200);
    expect(mocks.guardCalls).toHaveLength(1);
    expect(mocks.guardCalls[0].cost).toBe(1);
    expect(mocks.refundCalls).toHaveLength(0);
  });

  it("refId ثابت لعملية (مستند × طالب) — عقد idempotency", async () => {
    await POST(makeRequest(), { params: Promise.resolve({ id: "doc-1" }) });
    expect(mocks.guardCalls[0].refId).toBe("doc-summary:user-1:doc-1");
  });

  it("فشل المزوّد ⇒ استرجاع الحجز + 502", async () => {
    mocks.groqFails = true;
    const res = await POST(makeRequest(), { params: Promise.resolve({ id: "doc-1" }) });
    expect(res.status).toBe(502);
    expect(mocks.refundCalls).toEqual([["user-1", "doc-summary:user-1:doc-1"]]);
  });

  it("رصيد غير كافٍ ⇒ استجابة الحارس (402) والمزوّد لا يُستدعى إطلاقًا", async () => {
    mocks.guard = { ok: false, refId: "ref-1" };
    const res = await POST(makeRequest(), { params: Promise.resolve({ id: "doc-1" }) });
    expect(res.status).toBe(402);
    expect(mocks.groqCalls).toHaveLength(0);
    expect(mocks.refundCalls).toHaveLength(0);
  });
});
