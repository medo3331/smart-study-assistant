/**
 * 🔭 P3 — اختبارات رؤية الصفحات: البوابة، السقف، الكاش، ومسار المزوّد.
 * كل الشبكة مُستبدلة بـ fetch-mock — لا نداءات فعلية.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";

import {
  transcribePageWithVision,
  isPageVisionEnabled,
  maxVisionPages,
  hasVisionProvider,
  clearVisionCacheForTests,
} from "@/lib/ai/ingest/page-vision";
import { isPlausibleGeminiKey } from "@/lib/ai/gemini";
import { analyzePageRegion } from "@/lib/ai/ingest/page-vision";
import { __resetOpenRouterQuotaForTests } from "@/lib/ai/openrouter-quota";

const LONG_TEXT =
  "Types of e-commerce include B2B transactions between companies and B2C sales to end consumers with clear definitions";

function openRouterResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200 },
  );
}

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);

beforeEach(() => {
  __resetOpenRouterQuotaForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.PAGE_VISION_DISABLED;
  delete process.env.PAGE_VISION_MAX_PAGES;
  clearVisionCacheForTests();
  __resetOpenRouterQuotaForTests();
});

/* ═══════════ البوابة والسقف والمفتاح ═══════════ */

describe("isPlausibleGeminiKey — صيغة مفتاح Google فقط", () => {
  it("مفتاح AIza سليم الصيغة ⇒ true", () => {
    expect(isPlausibleGeminiKey("AIzaSyD" + "x".repeat(30))).toBe(true);
  });

  it("مفتاح Google الجديد بصيغة AQ. ⇒ true", () => {
    expect(isPlausibleGeminiKey("AQ.Ab" + "x".repeat(40))).toBe(true);
  });

  it("مفتاح NVIDIA بصيغة sk- (الحالي الباطل) ⇒ false — لا نداءات مضمونة الفشل", () => {
    expect(isPlausibleGeminiKey("sk-or-v1-abcdef1234567890")).toBe(false);
  });

  it("سلسلة قصيرة بعد AQ. ⇒ false — مش مفتاح حقيقي", () => {
    expect(isPlausibleGeminiKey("AQ.short")).toBe(false);
  });

  it("فارغ/غير معرف ⇒ false", () => {
    expect(isPlausibleGeminiKey(undefined)).toBe(false);
    expect(isPlausibleGeminiKey("")).toBe(false);
    expect(isPlausibleGeminiKey("   ")).toBe(false);
  });
});

describe("بوابة الرؤية والسقف", () => {
  it("مفعّلة افتراضيًا (opt-out) — وتُعطّل بـ PAGE_VISION_DISABLED", () => {
    expect(isPageVisionEnabled()).toBe(true);
    process.env.PAGE_VISION_DISABLED = "1";
    expect(isPageVisionEnabled()).toBe(false);
  });

  it("سقف افتراضي 4 صفحات وقابل للضبط", () => {
    expect(maxVisionPages()).toBe(4);
    process.env.PAGE_VISION_MAX_PAGES = "2";
    expect(maxVisionPages()).toBe(2);
  });

  it("لا مزوّد رؤية (مفتاح NVIDIA الباطل لا يُحسب) ⇒ hasVisionProvider=false", () => {
    process.env.GEMINI_API_KEY = "sk-or-v1-invalid-nvidia-key-format";
    expect(hasVisionProvider()).toBe(false);
    process.env.OPENROUTER_API_KEY = "test-or-key";
    expect(hasVisionProvider()).toBe(true);
  });
});

/* ═══════════ transcribePageWithVision ═══════════ */

describe("transcribePageWithVision — مسار المزوّد والكاش", () => {
  it("بلا مفاتيح ⇒ null فورًا بلا أي نداءات شبكة", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await transcribePageWithVision(PNG, { pageNumber: 1 })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("OpenRouter ناجح ⇒ النص المنسوخ (مزوّد الرؤية الفعلي اليوم)", async () => {
    process.env.OPENROUTER_API_KEY = "test-or-key";
    const fetchMock = vi.fn(async () => openRouterResponse(LONG_TEXT));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const text = await transcribePageWithVision(PNG, { pageNumber: 7 });
    expect(text).toBe(LONG_TEXT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("الكاش: نفس الصورة مرة ثانية ⇒ صفر نداءات (لا إرسال صفحة مرتين)", async () => {
    process.env.OPENROUTER_API_KEY = "test-or-key";
    const fetchMock = vi.fn(async () => openRouterResponse(LONG_TEXT));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await transcribePageWithVision(PNG, { pageNumber: 1 });
    const second = await transcribePageWithVision(PNG, { pageNumber: 1 });
    expect(second).toBe(LONG_TEXT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("فشل المزوّد ⇒ null بلا رمي (فشل صفحة لا يُسقط المستند)", async () => {
    process.env.OPENROUTER_API_KEY = "test-or-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch,
    );
    expect(await transcribePageWithVision(PNG, { pageNumber: 3 })).toBeNull();
  });

  it("رد الرؤية بلا نص كافٍ (صفحة غير قابلة للقراءة) ⇒ null ويُكاشى (لا إعادة نداء)", async () => {
    process.env.OPENROUTER_API_KEY = "test-or-key";
    const fetchMock = vi.fn(async () => openRouterResponse("EMPTY"));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    expect(await transcribePageWithVision(PNG, { pageNumber: 2 })).toBeNull();
    expect(await transcribePageWithVision(PNG, { pageNumber: 2 })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("Gemini بمفتاح صالح الصيغة يُقدَّم أولًا — والباطل يُتخطى لصالح OpenRouter", async () => {
    // مفتاح باطل بالصيغة ⇒ مرشّح Gemini مستبعد، والمسار ينجح عبر OpenRouter.
    process.env.GEMINI_API_KEY = "sk-or-v1-invalid";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    const fetchMock = vi.fn(async () => openRouterResponse(LONG_TEXT));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const text = await transcribePageWithVision(PNG, { pageNumber: 1 });
    expect(text).toBe(LONG_TEXT);
    // النداء الوحيد ذهب لـ OpenRouter (لا محاولة Gemini مضمونة الفشل).
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("openrouter");
  });
});

/* ═══════════ P4b — تحليل منطقة (analyzePageRegion) ═══════════ */


describe("analyzePageRegion — الكاش والفشل الصادق", () => {
  beforeEach(() => {
    clearVisionCacheForTests();
    process.env.OPENROUTER_API_KEY = "test-or-key";
    delete process.env.GEMINI_API_KEY;
  });

  it("نفس القصّة + نفس السؤال ⇒ نداء واحد فقط (الكاش يمنع التكرار)", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "شرح مفصّل للرسمة المحددة بأسلوب تعليمي واضح" } }] }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    );
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const ctx = { pageNumber: 5, prompt: "اشرح الجزء" };
    const a = await analyzePageRegion(bytes, ctx);
    const b = await analyzePageRegion(bytes, ctx);
    expect(a).toContain("شرح مفصّل");
    expect(b).toBe(a);
    expect(calls).toBe(1); // الكاش منع النداء الثاني
  });

  it("سؤال مختلف على نفس القصّة ⇒ نداء جديد (مفتاح كاش مختلف)", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "شرح مفصّل للرسمة المحددة بأسلوب تعليمي واضح" } }] }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    );
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await analyzePageRegion(bytes, { pageNumber: 5, prompt: "س1" });
    await analyzePageRegion(bytes, { pageNumber: 5, prompt: "س2" });
    expect(calls).toBe(2);
  });

  it("رد تافه (<12 حرفًا) ⇒ null ومُكاشى كفشل (بلا نداء مكرر)", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "قصر" } }] }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    );
    const bytes = new Uint8Array([9, 9, 9]);
    const ctx = { pageNumber: 1, prompt: "اشرح" };
    expect(await analyzePageRegion(bytes, ctx)).toBeNull();
    expect(await analyzePageRegion(bytes, ctx)).toBeNull(); // من الكاش
    expect(calls).toBe(1);
  });

  it("فشل المزوّد ⇒ null بلا رمي", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    );
    const result = await analyzePageRegion(new Uint8Array([7]), {
      pageNumber: 2,
      prompt: "اشرح",
    });
    expect(result).toBeNull();
  });
});
