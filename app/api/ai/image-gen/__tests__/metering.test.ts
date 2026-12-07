/**
 * 🧾 إصلاح image-gen Shadow Metering — عقد الهوية
 *
 * يثبت أن `/api/ai/image-gen` يمرر سياق القياس وفق عقد usage-accounting:
 *   1. `operationId: null` — العمود uuid في قاعدة البيانات، وقيمة `ai_req:<uuid>`
 *      النصية كانت تُسقط الحدث بصمت (22P02 داخل recordAiUsage fire-safe).
 *   2. هوية الطلب النصية (مفتاح الحجز) تعيش في `idempotencyKey`.
 *   3. إعادة الطلب = هوية جديدة (طلب منطقي جديد) — لا تمرير هوية قديمة،
 *      والـdedupe الفعلي على مستوى الإدراج (مثبت في shadow-meter-wiring).
 *   4. لا تغيير في الحجز/الخصم/الاسترجاع/fallback — النطاق مقيّد بالقياس.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const guardMock = vi.hoisted(() => vi.fn());
const refundMock = vi.hoisted(() => vi.fn());
const rateLimitMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: guardMock,
  refundAiCreditIfNeeded: refundMock,
}));

vi.mock("@/lib/api-guard", () => ({
  requireUser: vi.fn(async () => ({
    user: { id: "user-1", is_anonymous: false },
    supabase: {},
    response: null,
  })),
  checkRateLimit: rateLimitMock,
  clampText: (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : ""),
}));

vi.mock("@/lib/ai/operations", () => ({ recordAiOperation: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/openrouter-image", () => ({
  OPENROUTER_IMAGE_MODELS: { "flux-2-pro": "black-forest-labs/flux.2-pro" },
}));

describe("image-gen /api/ai/image-gen — عقد قياس الظل", () => {
  let generateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    guardMock.mockReset();
    refundMock.mockReset();
    rateLimitMock.mockReset().mockResolvedValue(null);
    generateMock = vi.fn();
    vi.doMock("@/lib/ai/image-generator", () => ({
      generateEducationalImage: generateMock,
      imageProviderFor: () => "openrouter",
    }));
  });

  afterEach(() => {
    vi.doUnmock("@/lib/ai/image-generator");
  });

  async function callRoute() {
    const { POST } = await import("@/app/api/ai/image-gen/route");
    const req = { json: vi.fn().mockResolvedValue({ prompt: "خلية نبات" }) };
    return POST(req as unknown as Request);
  }

  it("operationId=null دائمًا — قيمة ai_req:<uuid> النصية لا تصل إلى عمود uuid أبدًا", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:9b6f0c1e-1234-4abc-9def-000000000001" });
    generateMock.mockResolvedValue({ url: "https://img", model: "openrouter-flux", cost: 0.0315 });

    const res = await callRoute();
    expect(res.status).toBe(200);
    expect(generateMock).toHaveBeenCalledTimes(1);

    const metering = (generateMock.mock.calls[0][0] as Record<string, unknown>).metering as Record<string, unknown>;
    expect(metering.operationId).toBeNull();
  });

  it("هوية الطلب النصية (مفتاح الحجز) محفوظة في idempotencyKey", async () => {
    const refId = "ai_req:9b6f0c1e-1234-4abc-9def-000000000002";
    guardMock.mockResolvedValue({ ok: true, refId });
    generateMock.mockResolvedValue({ url: "https://img", model: "openrouter-flux", cost: 0.0315 });

    await callRoute();

    const metering = (generateMock.mock.calls[0][0] as Record<string, unknown>).metering as Record<string, unknown>;
    expect(metering.idempotencyKey).toBe(refId);
    expect(metering.userId).toBe("user-1");
    // الهوية نفسها لكل محاولات السلسلة — قيمة واحدة تُمرر، والattemptNo يميّزها.
  });

  it("إعادة الطلب ⇒ هوية جديدة (طلب منطقي جديد) ولا تكرار لهوية سابقة", async () => {
    guardMock
      .mockResolvedValueOnce({ ok: true, refId: "ai_req:11111111-1111-4111-8111-111111111111" })
      .mockResolvedValueOnce({ ok: true, refId: "ai_req:22222222-2222-4222-8222-222222222222" });
    generateMock.mockResolvedValue({ url: "https://img", model: "openrouter-flux", cost: 0.0315 });

    await callRoute();
    await callRoute();

    expect(generateMock).toHaveBeenCalledTimes(2);
    const ids = generateMock.mock.calls.map(
      (c) => (c[0] as Record<string, unknown>).metering && ((c[0] as Record<string, unknown>).metering as Record<string, unknown>).idempotencyKey,
    );
    expect(ids[0]).not.toBe(ids[1]);
    // القيد (user_id, idempotency_key, attempt_no) يمنع تكرار نفس المحاولة
    // عند إعادة إدراج نفس الهوية — مثبت في shadow-meter-wiring.test.ts.
  });

  it("لا تغيير في الحجز/الاسترجاع: الحجز قبل المزود، والفشل ⇒ refund مرة واحدة", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:33333333-3333-4333-8333-333333333333" });
    generateMock.mockRejectedValue(new Error("all providers down"));

    const res = await callRoute();
    expect(res.status).toBe(502);
    // الحجز حدث قبل استدعاء المولّد (المولّد استُدعي فعليًا).
    expect(guardMock).toHaveBeenCalledTimes(1);
    expect(generateMock).toHaveBeenCalledTimes(1);
    // refund مرة واحدة بالضبط — القياس لا يضيف ولا يكرّر محاسبة.
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), "user-1", "ai_req:33333333-3333-4333-8333-333333333333");
  });

  it("فشل الحجز ⇒ المولّد لا يُستدعى إطلاقًا ولا قياس", async () => {
    guardMock.mockResolvedValue({ ok: false, response: new Response("{}", { status: 402 }) });
    const res = await callRoute();
    expect(res.status).toBe(402);
    expect(generateMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });
});
