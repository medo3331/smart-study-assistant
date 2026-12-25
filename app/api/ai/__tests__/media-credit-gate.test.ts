/**
 * 🚫 P0-2 — بوابة الكريدت على فرع الوسائط في /api/ai
 *
 * الخلل الأصلي: فرع image_generation/image_edit/video_generation كان يرجع
 * **قبل** الـ credit guard ⇒ توليد صور/فيديو مدفوع (OpenRouter flux/DALL-E/
 * Gemini) بلا حجز وبلا حد حتى للمسجّلين.
 *
 * الإصلاح: guardAiAccessAndReserve بسعر CREDIT_COSTS["image-gen"] قبل أي مزود،
 * وrefund عند فشل المزود. الاختبار يثبت: فشل الحجز ⇒ المزود **لا يُستدعى فعلًا**.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const guardMock = vi.hoisted(() => vi.fn());
const refundMock = vi.hoisted(() => vi.fn());
const generateImageMock = vi.hoisted(() => vi.fn());
const generateVideoMock = vi.hoisted(() => vi.fn());
const quotaMock = vi.hoisted(() => vi.fn());
const resolveActorMock = vi.hoisted(() => vi.fn());
const rateLimitMock = vi.hoisted(() => vi.fn());
const recordOpMock = vi.hoisted(() => vi.fn());
const toPublicErrorMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-guard", () => ({
  requireUser: vi.fn(async () => ({
    user: { id: "user-1", email: "u@test.dev", is_anonymous: false },
    supabase: { from: () => { throw new Error("unexpected from()"); } },
    response: null,
  })),
  checkRateLimit: rateLimitMock,
  clampText: (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : ""),
}));
vi.mock("@/lib/policy", () => ({ resolveActor: resolveActorMock }));
vi.mock("@/lib/ai/quota-check", () => ({
  checkSubscriptionQuota: quotaMock,
  refundSubscriptionQuota: vi.fn(),
}));
vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: guardMock,
  refundAiCreditIfNeeded: refundMock,
}));
vi.mock("@/lib/ai/router", () => ({
  isImplementedAiTask: () => false,
  runAiTask: vi.fn(),
  generateImageWithFallback: generateImageMock,
  generateVideoWithFallback: generateVideoMock,
  toAiPublicError: toPublicErrorMock,
}));
vi.mock("@/lib/ai/operations", () => ({ recordAiOperation: recordOpMock }));
vi.mock("@/lib/ai/routing", () => ({ routeCandidates: vi.fn(() => []) }));
vi.mock("@/lib/ai/model-access", () => ({ filterAccessibleModels: vi.fn(() => []) }));
vi.mock("@/lib/ai/streaming-fallback", () => ({ streamWithFallback: vi.fn() }));
vi.mock("@/lib/ai/usage-context", () => ({ resolveUsageRequestContext: vi.fn(async () => null) }));

import { POST } from "../route";
import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";

function mediaRequest(task: string, prompt = "رسمة خلية نبات") {
  return {
    json: vi.fn().mockResolvedValue({ task, prompt }),
    headers: new Headers(),
  } as unknown as Request;
}

beforeEach(async () => {
  vi.clearAllMocks();
  // clearAllMocks لا يمسح mockImplementation — نعيد المستخدم الافتراضي
  // بعد اختبار الزائر حتى لا يتسرب guest-1 للاختبارات التالية.
  const { requireUser } = await import("@/lib/api-guard");
  (requireUser as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
    user: { id: "user-1", email: "u@test.dev", is_anonymous: false },
    supabase: { from: () => { throw new Error("unexpected from()"); } },
    response: null,
  }));
  rateLimitMock.mockResolvedValue(null);
  resolveActorMock.mockResolvedValue({ isOwner: false });
  quotaMock.mockResolvedValue({ allowed: true, reasonAr: null });
  toPublicErrorMock.mockReturnValue({ code: "PROVIDER_ERROR", message: "خطأ", retryable: true });
  recordOpMock.mockResolvedValue(undefined);
});

describe("P0-2 — بوابة الكريدت قبل مزودي الوسائط", () => {
  it("✅ حجز ناجح ⇒ المزود يُستدعى مرة واحدة بالسعر الموثق CREDIT_COSTS['image-gen']", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ref-media-1" });
    generateImageMock.mockResolvedValue({
      result: { url: "data:image/png;base64,x", provider: "openrouter", model: "flux.2-pro" },
      attempts: [],
    });

    const res = await POST(mediaRequest("image_generation"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(guardMock).toHaveBeenCalledTimes(1);
    expect(guardMock).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      expect.any(String),
      { isAnonymous: false, cost: CREDIT_COSTS["image-gen"] },
    );
    expect(generateImageMock).toHaveBeenCalledTimes(1);
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("⛔ فشل الحجز (رصيد غير كافٍ) ⇒ 402 والمزود لا يُستدعى إطلاقًا", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ ok: false, error: "رصيد AI Credits لا يكفي.", code: "INSUFFICIENT_CREDITS" }), { status: 402 }),
    });

    const res = await POST(mediaRequest("image_generation"));
    const body = await res.json();

    expect(res.status).toBe(402);
    // جسم رد الـguard مُعاد كما هو: code في المستوى الأعلى (flat)
    expect(body.code).toBe("INSUFFICIENT_CREDITS");
    // الحماية الحقيقية: المزود المدفوع لم يُستدعَ
    expect(generateImageMock).not.toHaveBeenCalled();
    expect(generateVideoMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("⛔ فشل الحجز للزائر (anonymous) ⇒ 429 والمزود لا يُستدعى", async () => {
    // requireUser مع is_anonymous: true — نعيد ضبط الـmock عبر mockImplementation
    const { requireUser } = await import("@/lib/api-guard");
    (requireUser as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      user: { id: "guest-1", email: null, is_anonymous: true },
      supabase: {},
      response: null,
    }));
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ ok: false, error: "وصلت للحد الأقصى للتجربة المجانية كزائر", code: "GUEST_RATE_LIMIT" }), { status: 429 }),
    });

    const res = await POST(mediaRequest("image_generation"));
    expect(res.status).toBe(429);
    expect(generateImageMock).not.toHaveBeenCalled();
    expect(guardMock).toHaveBeenCalledWith(
      expect.anything(),
      "guest-1",
      expect.any(String),
      { isAnonymous: true, cost: CREDIT_COSTS["image-gen"] },
    );
  });

  it("⛔ فشل المزود بعد حجز ناجح ⇒ refund بنفس refId", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ref-media-2" });
    generateImageMock.mockRejectedValue(new Error("provider down"));

    const res = await POST(mediaRequest("image_generation"));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(generateImageMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), "user-1", "ref-media-2");
  });

  it("⛔ video_generation تخضع لنفس البوابة", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ ok: false, error: "رصيد لا يكفي", code: "INSUFFICIENT_CREDITS" }), { status: 402 }),
    });

    const res = await POST(mediaRequest("video_generation", "فيديو عن الجاذبية"));
    expect(res.status).toBe(402);
    expect(generateVideoMock).not.toHaveBeenCalled();
    expect(generateImageMock).not.toHaveBeenCalled();
  });
});
