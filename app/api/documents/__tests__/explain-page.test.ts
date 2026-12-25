/**
 * 💳 اختبارات عقود مسار شرح الصفحة — app/api/documents/[id]/explain-page/route.ts
 *    + مسار صفحات المستند — app/api/documents/[id]/pages/route.ts
 *
 * يثبت (نفس منهجية summary-credits.test.ts):
 *   1) نجاح الشرح ⇒ حجز دون استرجاع (التسوية بالحجز — نفس نمط summary).
 *   2) فشل المزوّد ⇒ استرجاع الحجز + 502.
 *   3) رصيد غير كافٍ ⇒ استجابة الحارس 402 وعدم استدعاء المزوّد إطلاقًا.
 *   4) صفحة غير مقروءة/خارج النطاق ⇒ 422 **قبل** الحجز — صفر Credits وصفر AI.
 *   5) رقم صفحة غير صالح ⇒ 400.
 *   6) refId بصيغة (طالب×مستند×صفحة×سؤال) — عقد idempotency.
 *   7) الملكية: مستند لطالب آخر ⇒ 404.
 *   8) GET pages ⇒ صفحات بحالتها الصادقة.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

/* ── mocks ── */
const mocks = vi.hoisted(() => ({
  guardOk: true,
  guardCalls: [] as Array<Record<string, unknown>>,
  refundCalls: [] as Array<[string, string]>,
  groqCalls: [] as string[],
  groqFail: false,
  groqEmpty: false,
  docExists: true,
  docTitle: "محاضرة التجارة الإلكترونية",
  pageCount: 2,
  unreadPages: [] as number[],
  kbRows: [] as Array<{ source_page: string; content: string }>,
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
    if (mocks.groqEmpty) return { ok: true, content: "   ", model: "t" };
    return {
      ok: true,
      content: "شرح الصفحة بأسلوب تعليمي.\n[المصدر: محاضرة التجارة الإلكترونية — صفحة 2]",
      model: "t",
    };
  },
}));

import { POST as explainPOST } from "@/app/api/documents/[id]/explain-page/route";
import { GET as pagesGET } from "@/app/api/documents/[id]/pages/route";

/** Supabase mock — شبكة استعلامات getDocumentUnits + جلب العنوان. */
function makeSupabase(opts?: { exists?: boolean }) {
  const exists = opts?.exists ?? mocks.docExists;
  const sb = {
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
                          page_count: mocks.pageCount,
                          unread_pages: mocks.unreadPages,
                          title: mocks.docTitle,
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
              order: async () => ({ data: mocks.kbRows, error: null }),
            }),
          }),
        }),
      };
    },
  } as unknown as import("@supabase/supabase-js").SupabaseClient;
  return sb;
}

function explainRequest(page: unknown, question?: string) {
  return new Request("http://localhost/api/documents/doc-1/explain-page", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ page, ...(question !== undefined ? { question } : {}) }),
  });
}

function routeCtx(id = "doc-1") {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  mocks.guardOk = true;
  mocks.guardCalls.length = 0;
  mocks.refundCalls.length = 0;
  mocks.groqCalls.length = 0;
  mocks.groqFail = false;
  mocks.groqEmpty = false;
  mocks.docExists = true;
  mocks.docTitle = "محاضرة التجارة الإلكترونية";
  mocks.pageCount = 2;
  mocks.unreadPages = [];
  mocks.kbRows = [
    { source_page: "1", content: "صفحة عن مقدمة التجارة الإلكترونية وتعريفها" },
    { source_page: "2", content: "أنواع التجارة الإلكترونية B2B و B2C بتفصيل كافٍ للاختبار" },
  ];
  mocks.sb = makeSupabase();
});

describe("POST /api/documents/[id]/explain-page — عقود Credits والأدلة", () => {
  it("نجاح الشرح ⇒ 200 + استشهاد + حجز واحد دون استرجاع + تحقق ادعاءات", async () => {
    const res = await explainPOST(explainRequest(2), routeCtx());
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      page: number;
      explanation: string;
      citation: { documentId: string; title: string; page: number };
      verifiedClaims?: number;
      totalClaims?: number;
      claims?: Array<{ text: string; verified: boolean; evidencePages: number[] }>;
    };
    expect(data.ok).toBe(true);
    expect(data.page).toBe(2);
    expect(data.explanation).toContain("[المصدر:");
    expect(data.citation).toEqual({
      documentId: "doc-1",
      title: "محاضرة التجارة الإلكترونية",
      page: 2,
    });
    expect(mocks.guardCalls).toHaveLength(1);
    expect(mocks.refundCalls).toHaveLength(0); // لا استرجاع على نجاح
    // 🔍 تحقق الادعاءات (نفس محرك P2) — أرقام متسقة مع المصفوفة.
    expect(typeof data.verifiedClaims).toBe("number");
    expect(Array.isArray(data.claims)).toBe(true);
    expect(data.verifiedClaims).toBe(
      (data.claims ?? []).filter((c) => c.verified).length,
    );
    expect(data.totalClaims).toBe((data.claims ?? []).length);
  });

  it("refId بصيغة doc-explain:{user}:{doc}:{page}:{hash} — نفس السؤال نفس المرجع", async () => {
    await explainPOST(explainRequest(2, "فهمني B2B"), routeCtx());
    await explainPOST(explainRequest(2, "فهمني B2B"), routeCtx());
    const [first, second] = mocks.guardCalls;
    expect(first.refId).toMatch(/^doc-explain:user-1:doc-1:2:[0-9a-f]{8}$/);
    expect(second.refId).toBe(first.refId); // idempotent عبر إعادة المحاولة
  });

  it("سؤال مختلف على نفس الصفحة ⇒ مرجع مختلف", async () => {
    await explainPOST(explainRequest(2, "س1"), routeCtx());
    await explainPOST(explainRequest(2, "س2"), routeCtx());
    const [first, second] = mocks.guardCalls;
    expect(first.refId).not.toBe(second.refId);
  });

  it("فشل المزوّد ⇒ استرجاع الحجز + 502 (لا خصم على فشل)", async () => {
    mocks.groqFail = true;
    const res = await explainPOST(explainRequest(2), routeCtx());
    expect(res.status).toBe(502);
    expect(mocks.guardCalls).toHaveLength(1);
    expect(mocks.refundCalls).toEqual([["user-1", mocks.guardCalls[0].refId]]);
  });

  it("رد المزوّد فاضي ⇒ يُعامل كفشل (استرجاع + 502)", async () => {
    mocks.groqEmpty = true;
    const res = await explainPOST(explainRequest(2), routeCtx());
    expect(res.status).toBe(502);
    expect(mocks.refundCalls).toHaveLength(1);
  });

  it("رصيد غير كافٍ ⇒ 402 والمزوّد ما اتندهش أبدًا", async () => {
    mocks.guardOk = false;
    const res = await explainPOST(explainRequest(2), routeCtx());
    expect(res.status).toBe(402);
    expect(mocks.groqCalls).toHaveLength(0);
    expect(mocks.refundCalls).toHaveLength(0);
  });

  it("صفحة غير مقروءة ⇒ 422 PAGE_UNREADABLE **قبل** الحجز — صفر Credits صفر AI", async () => {
    mocks.unreadPages = [2];
    const res = await explainPOST(explainRequest(2), routeCtx());
    expect(res.status).toBe(422);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("PAGE_UNREADABLE");
    expect(mocks.guardCalls).toHaveLength(0);
    expect(mocks.groqCalls).toHaveLength(0);
  });

  it("صفحة خارج النطاق ⇒ 422 PAGE_OUT_OF_RANGE بلا حجز", async () => {
    const res = await explainPOST(explainRequest(99), routeCtx());
    expect(res.status).toBe(422);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("PAGE_OUT_OF_RANGE");
    expect(mocks.guardCalls).toHaveLength(0);
  });

  it("رقم صفحة غير صالح ⇒ 400 BAD_PAGE", async () => {
    for (const bad of ["x", 0, -3, 1.5, null]) {
      const res = await explainPOST(explainRequest(bad), routeCtx());
      expect(res.status).toBe(400);
    }
    expect(mocks.guardCalls).toHaveLength(0);
  });

  it("مستند لطالب آخر ⇒ 404 بلا أي حجز", async () => {
    mocks.sb = makeSupabase({ exists: false }); // استعلام الملكية لا يجد الصف ⇒ وحدات فاضية
    const res = await explainPOST(
      explainRequest(2),
      routeCtx("doc-other-user"),
    );
    expect(res.status).toBe(404);
    expect(mocks.guardCalls).toHaveLength(0);
  });
});

describe("GET /api/documents/[id]/pages — عارض الصفحات", () => {
  it("صفحات المستند بنصها وحالتها الصادقة", async () => {
    const res = await pagesGET(new Request("http://x"), routeCtx());
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      pageCount: number;
      unreadPages: number[];
      pages: Array<{ page: number; empty: boolean; text: string }>;
    };
    expect(data.ok).toBe(true);
    expect(data.pageCount).toBe(2);
    expect(data.pages[1].text).toContain("B2B");
  });

  it("مستند غير موجود ⇒ 404", async () => {
    mocks.sb = makeSupabase({ exists: false });
    const res = await pagesGET(
      new Request("http://x"),
      routeCtx("doc-other-user"),
    );
    expect(res.status).toBe(404);
  });
});
