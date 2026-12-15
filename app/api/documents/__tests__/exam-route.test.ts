/**
 * 💳 اختبارات عقود مسار الامتحان الذاتي — app/api/documents/[id]/exam/route.ts
 *
 * يثبت (نفس منهجية explain-page.test.ts):
 *   1) نجاح ⇒ 200 + أسئلة origin:"generated" + حجز واحد دون استرجاع.
 *   2) فشل المزوّد ⇒ استرجاع الحجز + 502.
 *   3) صفر أسئلة صالحة من رد المزوّد ⇒ استرجاع + 502 (لا خصم على فشل).
 *   4) رصيد غير كافٍ ⇒ 402 والمزوّد لا يُستدعى.
 *   5) مستند غير مفهرس/لطالب آخر ⇒ 404 **قبل** الحجز.
 *   6) صفحة غير مقروءة (نطاق مطلوب بلا محتوى) ⇒ 422 **قبل** الحجز.
 *   7) refId بصيغة (طالب×مستند×نطاق) — idempotency عبر إعادة المحاولة.
 *   8) سقف count وضبط النطاق لصفحة واحدة.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

/* ── mocks ── */
const mocks = vi.hoisted(() => ({
  guardOk: true,
  guardCalls: [] as Array<Record<string, unknown>>,
  refundCalls: [] as Array<[string, string]>,
  groqCalls: [] as string[],
  groqFail: false,
  groqReply: "" as string,
  docExists: true,
  docTitle: "محاضرة التجارة الإلكترونية",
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
    if (!mocks.guardOk) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({ ok: false, error: "رصيدك غير كافٍ." }),
          { status: 402, headers: { "Content-Type": "application/json" } },
        ),
      };
    }
    return { ok: true, refId: opts?.refId ?? "ref-1" };
  },
  refundAiCreditIfNeeded: async (_sb: unknown, userId: string, refId: string) => {
    mocks.refundCalls.push([userId, refId]);
  },
}));

vi.mock("@/lib/unified-ai/unified-ai", () => ({
  callGroqWithModel: async (prompt: string) => {
    mocks.groqCalls.push(prompt);
    if (mocks.groqFail) return { ok: false, error: "provider down" };
    return { ok: true, content: mocks.groqReply, model: "t" };
  },
}));

import { POST as examPOST } from "@/app/api/documents/[id]/exam/route";

/** Supabase mock — شبكة استعلامات getDocumentUnits + جلب العنوان. */
function makeSupabase(opts?: { exists?: boolean; kbRows?: Array<{ source_page: string; content: string }> }) {
  const exists = opts?.exists ?? mocks.docExists;
  const kbRows = opts?.kbRows ?? [
    { source_page: "1", content: "مقدمة عن التجارة الإلكترونية وتعريفها الأساسي" },
    { source_page: "2", content: "أنواع التجارة الإلكترونية B2B و B2C بتفصيل كافٍ للاختبار" },
    { source_page: "3", content: "خصائص التجارة الإلكترونية وأهدافها التعليمية" },
  ];
  return {
    from: (table: string) => {
      if (table === "documents") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () =>
                  exists
                    ? {
                        data: {
                          title: mocks.docTitle,
                          page_count: 3,
                          unread_pages: [],
                        },
                        error: null,
                      }
                    : { data: null, error: null },
              }),
            }),
          }),
        };
      }
      // knowledge_base
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: async () => ({ data: kbRows, error: null }),
            }),
          }),
        }),
      };
    },
  } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

function examRequest(body?: Record<string, unknown>) {
  return new Request("http://localhost/api/documents/doc-1/exam", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

function routeCtx(id = "doc-1") {
  return { params: Promise.resolve({ id }) };
}

function modelReplyWithQuestions(n: number, page = 2) {
  return JSON.stringify({
    questions: Array.from({ length: n }, (_, i) => ({
      type: "mcq",
      text: `سؤال اختبار طويل رقم ${i} عن الصفحة ${page}`,
      options: ["أ", "ب", "ج", "د"],
      correct: i % 4,
      sourcePage: page,
    })),
  });
}

beforeEach(() => {
  mocks.guardOk = true;
  mocks.guardCalls.length = 0;
  mocks.refundCalls.length = 0;
  mocks.groqCalls.length = 0;
  mocks.groqFail = false;
  mocks.docExists = true;
  mocks.docTitle = "محاضرة التجارة الإلكترونية";
  mocks.groqReply = modelReplyWithQuestions(5);
  mocks.sb = makeSupabase();
});

describe("POST /api/documents/[id]/exam — عقود Credits والأدلة", () => {
  it("نجاح ⇒ 200 + أسئلة origin:generated بمصدر صالح + حجز واحد دون استرجاع", async () => {
    const res = await examPOST(examRequest({ count: 5 }), routeCtx());
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      questions: Array<{
        origin: string;
        type: string;
        sourcePages: number[];
        options: string[] | null;
      }>;
      citation: { documentId: string; title: string };
    };
    expect(data.ok).toBe(true);
    expect(data.questions).toHaveLength(5);
    expect(data.questions.every((q) => q.origin === "generated")).toBe(true);
    expect(data.questions.every((q) => q.sourcePages.length === 1)).toBe(true);
    expect(data.citation.title).toBe("محاضرة التجارة الإلكترونية");
    expect(mocks.guardCalls).toHaveLength(1);
    expect(mocks.refundCalls).toHaveLength(0); // لا استرجاع على نجاح
  });

  it("refId بصيغة doc-exam:{user}:{doc}:{hash} — نفس النطاق نفس المرجع", async () => {
    await examPOST(examRequest({ count: 10 }), routeCtx());
    await examPOST(examRequest({ count: 10 }), routeCtx());
    const [first, second] = mocks.guardCalls;
    expect(first.refId).toMatch(/^doc-exam:user-1:doc-1:[0-9a-f]{8}$/);
    expect(second.refId).toBe(first.refId); // idempotent عبر إعادة المحاولة
  });

  it("نطاق مختلف (صفحة) ⇒ مرجع مختلف", async () => {
    await examPOST(examRequest({ count: 10 }), routeCtx());
    await examPOST(examRequest({ count: 10, page: 2 }), routeCtx());
    expect(mocks.guardCalls[0].refId).not.toBe(mocks.guardCalls[1].refId);
  });

  it("سقف count: 999 ⇒ يُقيد داخليًا (لا انفجار البرومبث)", async () => {
    await examPOST(examRequest({ count: 999 }), routeCtx());
    expect(mocks.groqCalls[0]).not.toContain("ولّد 999");
  });

  it("فشل المزوّد ⇒ استرجاع الحجز + 502 (لا خصم على فشل)", async () => {
    mocks.groqFail = true;
    const res = await examPOST(examRequest({}), routeCtx());
    expect(res.status).toBe(502);
    expect(mocks.guardCalls).toHaveLength(1);
    expect(mocks.refundCalls).toEqual([["user-1", mocks.guardCalls[0].refId]]);
  });

  it("رد المزوّد بلا أسئلة صالحة (مصادر خاطئة) ⇒ استرجاع + 502", async () => {
    mocks.groqReply = JSON.stringify({
      questions: [
        {
          type: "mcq",
          text: "سؤال بمصدر صفحة غير موجود نهائيًا",
          options: ["أ", "ب"],
          correct: 0,
          sourcePage: 999,
        },
      ],
    });
    const res = await examPOST(examRequest({}), routeCtx());
    expect(res.status).toBe(502);
    expect(mocks.refundCalls).toHaveLength(1); // لا خصم على نتيجة غير موثوقة
  });

  it("رد المزوّد غير JSON ⇒ استرجاع + 502", async () => {
    mocks.groqReply = "عذرًا لا أستطيع";
    const res = await examPOST(examRequest({}), routeCtx());
    expect(res.status).toBe(502);
    expect(mocks.refundCalls).toHaveLength(1);
  });

  it("رصيد غير كافٍ ⇒ 402 والمزوّد ما اتندهش أبدًا", async () => {
    mocks.guardOk = false;
    const res = await examPOST(examRequest({}), routeCtx());
    expect(res.status).toBe(402);
    expect(mocks.groqCalls).toHaveLength(0);
    expect(mocks.refundCalls).toHaveLength(0);
  });

  it("مستند لطالب آخر ⇒ 404 بلا أي حجز", async () => {
    mocks.sb = makeSupabase({ exists: false });
    const res = await examPOST(examRequest({}), routeCtx("doc-other-user"));
    expect(res.status).toBe(404);
    expect(mocks.guardCalls).toHaveLength(0);
  });

  it("صفحة مطلوبة غير مقروءة (خارج الصفحات المفهرسة) ⇒ 422 **قبل** الحجز", async () => {
    const res = await examPOST(examRequest({ page: 7 }), routeCtx());
    expect(res.status).toBe(422);
    expect(mocks.guardCalls).toHaveLength(0);
    expect(mocks.groqCalls).toHaveLength(0);
  });

  it("نطاق صفحة صالحة ⇒ البرومبث يحتوي نص تلك الصفحة فقط", async () => {
    await examPOST(examRequest({ page: 2, count: 5 }), routeCtx());
    expect(mocks.groqCalls[0]).toContain("B2B");
    expect(mocks.groqCalls[0]).not.toContain("خصائص التجارة الإلكترونية وأهدافها");
  });
});
