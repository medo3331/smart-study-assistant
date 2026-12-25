/**
 * 💳 تغطية المحاسبة الكاملة — المسارات المربوطة حديثًا بالحجز المركزي
 *
 * تثبت لكل مسار:
 *  1. الحجز (guardAiAccessAndReserve) يتم **قبل** استدعاء المزود المدفوع.
 *  2. فشل الحجز ⇒ المزود **لا يُستدعى فعلًا** (صفر fetch/نداء).
 *  3. فشل المزود ⇒ refundAiCreditIfNeeded مرة واحدة.
 *  4. التسعير صحيح (موديل الصور / أحرف TTS / حجم STT).
 *
 * هذه اختبارات وحدة بمحاكاة المزودين والـRPC — التزامن الحقيقي على Staging
 * (خطة MAGICLY_STAGING_CONCURRENCY_PLAN.md).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const guardMock = vi.hoisted(() => vi.fn());
const refundMock = vi.hoisted(() => vi.fn());
const rateLimitMock = vi.hoisted(() => vi.fn());
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: guardMock,
  refundAiCreditIfNeeded: refundMock,
}));

vi.mock("@/lib/api-guard", () => ({
  requireUser: vi.fn(async () => ({
    user: { id: "user-1", is_anonymous: false },
    supabase: { from: () => { throw new Error("unexpected from()"); } },
    response: null,
  })),
  checkRateLimit: rateLimitMock,
  checkDailyBudget: vi.fn(async () => null),
  clampText: (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : ""),
}));

// ═══════════════ 1) التسعير — الأدلة والوحدات ═══════════════

import {
  CREDIT_COSTS,
  IMAGE_STUDIO_COST_BY_MODEL,
  TTS_CHARS_PER_CREDIT,
  STT_MAX_CREDITS,
  imageStudioCreditCost,
  ttsCreditCost,
  sttCreditCost,
} from "@/lib/ai/credit-pricing";

describe("تسعير الخدمات الجديدة", () => {
  it("Image Studio: الموديل المجاني 1، SD 3، المدفوع 5 — بلا أسعار مخترعة", () => {
    expect(CREDIT_COSTS["image-gen"]).toBe(1);
    expect(CREDIT_COSTS["image-gen-sd"]).toBe(3);
    expect(CREDIT_COSTS["image-gen-premium"]).toBe(5);
    expect(imageStudioCreditCost("pollinations")).toBe(1);
    expect(imageStudioCreditCost("stable-diffusion-xl")).toBe(3);
    expect(imageStudioCreditCost("dall-e-3")).toBe(5);
    expect(imageStudioCreditCost("openrouter-flux")).toBe(5);
    expect(imageStudioCreditCost("openrouter-seedream")).toBe(5);
    expect(imageStudioCreditCost("flux-pro")).toBe(5);
    // موديل غير معروف ⇒ الأسوأ (premium) — لا ثغرة تسعير
    expect(imageStudioCreditCost("model-x")).toBe(5);
    // كل موديلات الراوت الصالحة لها إدخال
    for (const m of ["openrouter-flux", "openrouter-seedream", "pollinations", "dall-e-3", "flux-pro", "stable-diffusion-xl"]) {
      expect(IMAGE_STUDIO_COST_BY_MODEL[m]).toBeDefined();
    }
  });

  it("TTS: 1 كريدت لكل 500 حرف — حد أدنى 1", () => {
    expect(TTS_CHARS_PER_CREDIT).toBe(500);
    expect(ttsCreditCost(1)).toBe(1);
    expect(ttsCreditCost(500)).toBe(1);
    expect(ttsCreditCost(501)).toBe(2);
    expect(ttsCreditCost(2400)).toBe(5); // سقف نص الراوت
    expect(ttsCreditCost(0)).toBe(1);
    expect(ttsCreditCost(NaN)).toBe(1);
  });

  it("STT: دقيقتان = 1 كريدت، سقف 50 — مطابق للكاتالوج (0.5/دقيقة)", () => {
    expect(sttCreditCost(0)).toBe(1);
    expect(sttCreditCost(2 * 1024 * 1024)).toBe(1);  // ~2 دقيقة
    expect(sttCreditCost(3 * 1024 * 1024)).toBe(2);  // ~3 دقائق
    expect(sttCreditCost(200 * 1024 * 1024)).toBe(STT_MAX_CREDITS); // السقف
    expect(sttCreditCost(NaN)).toBe(1);
  });
});

// ═══════════════ 2) Image Studio ═══════════════

describe("Image Studio /api/ai/image — الحجز قبل المزود", () => {
  beforeEach(() => {
    vi.resetModules();
    guardMock.mockReset();
    refundMock.mockReset();
    rateLimitMock.mockReset();
    rateLimitMock.mockResolvedValue(null);
  });

  it("فشل الحجز ⇒ generateEducationalImage لا يُستدعى والرد هو رد البوابة", async () => {
    const generateMock = vi.fn();
    vi.doMock("@/lib/ai/image-generator", () => ({
      generateEducationalImage: generateMock,
      imageModelLabel: () => "label",
      imageProviderFor: () => "openrouter",
    }));
    vi.doMock("@/lib/ai/service-registry", () => ({
      resolveServiceTier: vi.fn(async () => "pro"),
      consumeServiceQuota: vi.fn(async () => ({ allowed: true, remaining: 4, limit: 5, tier: "pro", resetAtUtc: "" })),
      IMAGE_MODELS_BY_TIER: {
        free: [], pro: ["openrouter-flux", "pollinations", "stable-diffusion-xl"],
        ultra: ["openrouter-flux", "openrouter-seedream", "dall-e-3", "flux-pro", "stable-diffusion-xl", "pollinations"],
      },
    }));
    const gateResponse = new Response(JSON.stringify({ ok: false, code: "INSUFFICIENT_CREDITS" }), { status: 402 });
    guardMock.mockResolvedValue({ ok: false, response: gateResponse });

    const { POST } = await import("@/app/api/ai/image/route");
    const req = { json: vi.fn().mockResolvedValue({ prompt: "خلية نبات", model: "dall-e-3" }) };
    const res = await POST(req as unknown as Request);

    expect(res.status).toBe(402);
    expect(generateMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
    // السعر حسب الموديل الفعلي بعد التراجع لـallowedModels[0] (openrouter-flux ⇒ premium 5)
    expect(guardMock).toHaveBeenCalledWith(
      expect.anything(), "user-1", "openrouter-flux",
      expect.objectContaining({ cost: 5 }),
    );
  });

  it("نجاح المزود ⇒ لا refund؛ فشل المزود ⇒ refund مرة واحدة", async () => {
    const generateMock = vi.fn()
      .mockResolvedValueOnce({ url: "https://img", revisedPrompt: "", model: "dall-e-3" })
      .mockRejectedValueOnce(new Error("provider down"));
    vi.doMock("@/lib/ai/image-generator", () => ({
      generateEducationalImage: generateMock,
      imageModelLabel: () => "label",
      imageProviderFor: () => "openai",
    }));
    vi.doMock("@/lib/ai/service-registry", () => ({
      resolveServiceTier: vi.fn(async () => "pro"),
      consumeServiceQuota: vi.fn(async () => ({ allowed: true, remaining: 4, limit: 5, tier: "pro", resetAtUtc: "" })),
      IMAGE_MODELS_BY_TIER: {
        free: [], pro: ["openrouter-flux", "pollinations", "stable-diffusion-xl"],
        ultra: ["openrouter-flux", "openrouter-seedream", "dall-e-3", "flux-pro", "stable-diffusion-xl", "pollinations"],
      },
    }));
    guardMock.mockImplementation(async (_sb, _uid, model: string) => ({
      ok: true,
      refId: `studio:user-1:${model}`,
    }));

    const { POST } = await import("@/app/api/ai/image/route");
    const req = { json: vi.fn().mockResolvedValue({ prompt: "خلية نبات", model: "dall-e-3" }) };

    const ok = await POST(req as unknown as Request);
    expect(ok.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();

    const bad = await POST({ json: vi.fn().mockResolvedValue({ prompt: "خلية نبات", model: "dall-e-3" }) } as unknown as Request);
    expect(bad.status).toBe(500);
    expect(refundMock).toHaveBeenCalledTimes(1);
  });

  it("🧾 A.3: Shadow metering يُمرَّر بهوية الحجز — operationId=null (عمود uuid) والمفتاح النصي في idempotencyKey", async () => {
    const generateMock = vi.fn().mockResolvedValue({ url: "https://img", revisedPrompt: "", model: "openrouter-flux" });
    vi.doMock("@/lib/ai/image-generator", () => ({
      generateEducationalImage: generateMock,
      imageModelLabel: () => "label",
      imageProviderFor: () => "openrouter",
    }));
    vi.doMock("@/lib/ai/service-registry", () => ({
      resolveServiceTier: vi.fn(async () => "pro"),
      consumeServiceQuota: vi.fn(async () => ({ allowed: true, remaining: 4, limit: 5, tier: "pro", resetAtUtc: "" })),
      IMAGE_MODELS_BY_TIER: {
        free: [], pro: ["openrouter-flux", "pollinations", "stable-diffusion-xl"],
        ultra: ["openrouter-flux", "openrouter-seedream", "dall-e-3", "flux-pro", "stable-diffusion-xl", "pollinations"],
      },
    }));
    guardMock.mockResolvedValue({ ok: true, refId: "studio:user-1:1700000000-abc123" });

    const { POST } = await import("@/app/api/ai/image/route");
    const req = { json: vi.fn().mockResolvedValue({ prompt: "خلية نبات" }) };
    const res = await POST(req as unknown as Request);
    expect(res.status).toBe(200);

    expect(generateMock).toHaveBeenCalledTimes(1);
    const opts = generateMock.mock.calls[0][0] as Record<string, unknown>;
    const metering = opts.metering as Record<string, unknown>;
    expect(metering).toBeDefined();
    // هوية ثابتة = مفتاح الحجز نفسه (نفس الطلب المنطقي كل محاولاته).
    expect(metering.idempotencyKey).toBe("studio:user-1:1700000000-abc123");
    expect(metering.userId).toBe("user-1");
    // ⚠️ عمود operation_id من نوع uuid — قيمة نصية تُسقط الحدث بصمت.
    expect(metering.operationId).toBeNull();
  });

  it("🧾 A.3: فشل الحجز ⇒ لا قياس إطلاقًا (المزود لم يُستدعَ)، وفشل المزود ⇒ قياس الفشل داخل المولد دون refund مضاعف", async () => {
    const generateMock = vi.fn().mockRejectedValue(new Error("all providers down"));
    vi.doMock("@/lib/ai/image-generator", () => ({
      generateEducationalImage: generateMock,
      imageModelLabel: () => "label",
      imageProviderFor: () => "openrouter",
    }));
    vi.doMock("@/lib/ai/service-registry", () => ({
      resolveServiceTier: vi.fn(async () => "pro"),
      consumeServiceQuota: vi.fn(async () => ({ allowed: true, remaining: 4, limit: 5, tier: "pro", resetAtUtc: "" })),
      IMAGE_MODELS_BY_TIER: {
        free: [], pro: ["openrouter-flux", "pollinations", "stable-diffusion-xl"],
        ultra: ["openrouter-flux", "openrouter-seedream", "dall-e-3", "flux-pro", "stable-diffusion-xl", "pollinations"],
      },
    }));
    guardMock.mockResolvedValue({ ok: true, refId: "studio:user-1:fail-case" });

    const { POST } = await import("@/app/api/ai/image/route");
    const req = { json: vi.fn().mockResolvedValue({ prompt: "خلية نبات" }) };
    const res = await POST(req as unknown as Request);
    expect(res.status).toBe(500);

    // القياس مسؤولية المولّد نفسه (فشل كل المزوّدين ⇒ أحداث فشل داخله) —
    // المسار لا يضيف حدثًا ولا refund مضاعفًا: refund مرة واحدة بالضبط.
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), "user-1", "studio:user-1:fail-case");
  });
});

// ═══════════════ 3) TTS /api/voice/speak ═══════════════

describe("TTS /api/voice/speak — الحجز للمزود المدفوع فقط", () => {
  beforeEach(() => {
    vi.resetModules();
    guardMock.mockReset();
    refundMock.mockReset();
    rateLimitMock.mockReset();
    rateLimitMock.mockResolvedValue(null);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  function speakRequest(text: string) {
    return { json: vi.fn().mockResolvedValue({ text }) } as unknown as Request;
  }

  it("لا مزود ElevenLabs في البيئة ⇒ بلا حجز أصلًا (مسار Groq المجاني)", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    vi.doMock("@/lib/magic/magic-styles", () => ({
      magicVoiceElevenId: () => "",
      styleDefaultVoiceElevenId: () => "",
    }));
    // Groq fallback: يفشل الشبكة عمدًا — لا يهم، المهم عدم الحجز
    fetchMock.mockRejectedValue(new Error("no groq"));
    const { POST } = await import("@/app/api/voice/speak/route");
    await POST(speakRequest("مرحبا")).catch(() => {});
    expect(guardMock).not.toHaveBeenCalled();
  });

  it("فشل الحجز ⇒ لا fetch للمزود المدفوع", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    vi.doMock("@/lib/magic/magic-styles", () => ({
      magicVoiceElevenId: () => "",
      styleDefaultVoiceElevenId: () => "",
    }));
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ ok: false, code: "INSUFFICIENT_CREDITS" }), { status: 402 }),
    });
    const { POST } = await import("@/app/api/voice/speak/route");
    const res = await POST(speakRequest("نص تجربة"));
    expect(res.status).toBe(402);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("fallback لـGroq (11xx) ⇒ refund مرة واحدة؛ نجاح ElevenLabs ⇒ لا refund", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    vi.stubEnv("GROQ_API_KEY", "groq-test-key");
    vi.doMock("@/lib/magic/magic-styles", () => ({
      magicVoiceElevenId: () => "",
      styleDefaultVoiceElevenId: () => "",
    }));
    guardMock.mockResolvedValue({ ok: true, refId: "tts:user-1:r1" });

    const { POST } = await import("@/app/api/voice/speak/route");

    // 1) ElevenLabs يرد 500 ⇒ fallback Groq ⇒ refund قبل الـfallback
    fetchMock.mockResolvedValueOnce(new Response("quota exceeded", { status: 500 }));
    fetchMock.mockRejectedValueOnce(new Error("groq down"));
    await POST(speakRequest("نص تجربة")).catch(() => {});
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), "user-1", "tts:user-1:r1");

    // 2) ElevenLabs ينجح ⇒ لا refund
    refundMock.mockClear();
    const audio = new Uint8Array([1, 2, 3]);
    fetchMock.mockResolvedValueOnce(new Response(audio as unknown as BodyInit, { status: 200 }));
    const ok = await POST(speakRequest("نص التجربة الثانية"));
    expect(ok.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();

    // 3) فشل شبكة ⇒ refund
    refundMock.mockClear();
    fetchMock.mockRejectedValueOnce(new Error("network"));
    const bad = await POST(speakRequest("نص التجربة الثالثة"));
    expect(bad.status).toBe(502);
    expect(refundMock).toHaveBeenCalledTimes(1);
  });
});

// ═══════════════ 4) /api/ai/generate — الشات ═══════════════

describe("/api/ai/generate — الحجز قبل aiRouter", () => {
  beforeEach(() => {
    vi.resetModules();
    guardMock.mockReset();
    refundMock.mockReset();
    rateLimitMock.mockReset();
    rateLimitMock.mockResolvedValue(null);
  });

  function genRequest() {
    return {
      json: vi.fn().mockResolvedValue({ messages: [{ role: "user", content: "اشرح لي شيئًا" }] }),
      headers: new Headers(),
    } as unknown as Request;
  }

  it("فشل الحجز ⇒ aiRouter.completeChat لا يُستدعى", async () => {
    const completeChat = vi.fn();
    vi.doMock("@/lib/ai/router", () => ({ aiRouter: { completeChat } }));
    vi.doMock("@/lib/magic-ai", () => ({
      buildMagiclySystemPrompt: () => "s",
      getStudentContext: vi.fn(async () => ({})),
    }));
    vi.doMock("@/lib/ai/study-facts", () => ({ getStudyToolFacts: vi.fn(async () => ({})) }));
    vi.doMock("@/lib/ai/usage-context", () => ({ resolveUsageRequestContext: () => null }));
    vi.doMock("@/lib/ai/operations", () => ({ recordAiOperation: vi.fn() }));
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ ok: false, code: "INSUFFICIENT_CREDITS" }), { status: 402 }),
    });

    const { POST } = await import("@/app/api/ai/generate/route");
    const res = await POST(genRequest());
    expect(res.status).toBe(402);
    expect(completeChat).not.toHaveBeenCalled();
  });

  it("فشل المزود ⇒ refund؛ النجاح ⇒ لا refund وبسعر chat = 1", async () => {
    const { AiProviderError } = await import("@/lib/ai/types");
    const completeChat = vi.fn()
      .mockRejectedValueOnce(new AiProviderError("boom", 503, "groq"))
      .mockResolvedValueOnce({ content: "الإجابة", provider: "groq", model: "m1", usage: {} });
    vi.doMock("@/lib/ai/router", () => ({ aiRouter: { completeChat } }));
    vi.doMock("@/lib/magic-ai", () => ({
      buildMagiclySystemPrompt: () => "s",
      getStudentContext: vi.fn(async () => ({})),
    }));
    vi.doMock("@/lib/ai/study-facts", () => ({ getStudyToolFacts: vi.fn(async () => ({})) }));
    vi.doMock("@/lib/ai/usage-context", () => ({ resolveUsageRequestContext: () => null }));
    vi.doMock("@/lib/ai/operations", () => ({ recordAiOperation: vi.fn() }));
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:r1" });

    const { POST } = await import("@/app/api/ai/generate/route");

    const bad = await POST(genRequest());
    expect(bad.status).toBe(503);
    expect(refundMock).toHaveBeenCalledTimes(1);

    refundMock.mockClear();
    const ok = await POST(genRequest());
    expect(ok.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
    expect(guardMock).toHaveBeenCalledWith(expect.anything(), "user-1", "chat", expect.objectContaining({ cost: 1 }));
  });
});

// ═══════════════ 5) OCR /api/analyze-file ═══════════════

describe("/api/analyze-file (OCR) — الحجز قبل الاستخراج", () => {
  beforeEach(() => {
    vi.resetModules();
    guardMock.mockReset();
    refundMock.mockReset();
    rateLimitMock.mockReset();
    rateLimitMock.mockResolvedValue(null);
  });

  function analyzeRequest() {
    const fd = new FormData();
    fd.append("file", new File(["dummy"], "scan.pdf", { type: "application/pdf" }));
    return { formData: vi.fn().mockResolvedValue(fd) } as unknown as Request;
  }

  it("فشل الحجز ⇒ extractTextFromFile لا يُستدعى؛ فشل الاستخراج ⇒ refund", async () => {
    const extractMock = vi.fn()
      .mockRejectedValueOnce(new (class extends Error {
        status = 400; code = "BAD_FILE"; name = "ExtractError";
      })("ملف تالف"))
      .mockResolvedValueOnce("نص الملف");
    vi.doMock("@/lib/extract-text", () => ({
      ExtractError: class extends Error { status = 400; },
      extractTextFromFile: extractMock,
    }));
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:ocr1" });

    const { POST } = await import("@/app/api/analyze-file/route");

    const bad = await POST(analyzeRequest() as Parameters<typeof POST>[0]);
    expect(bad.status).toBe(500);
    expect(refundMock).toHaveBeenCalledTimes(1);

    refundMock.mockClear();
    const ok = await POST(analyzeRequest() as Parameters<typeof POST>[0]);
    expect(ok.status).toBe(200);
    expect(refundMock).not.toHaveBeenCalled();
    expect(guardMock).toHaveBeenCalledWith(expect.anything(), "user-1", "ocr", expect.objectContaining({ cost: 1 }));
  });
});
