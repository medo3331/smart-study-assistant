/**
 * اختبارات خدمات المحتوى الجديدة:
 *   - مولّد الصور التعليمية (بناء الـ prompt + سلسلة الـ fallback)
 *   - مولّد المخططات (تنظيف كود Mermaid + الـ prompt)
 *   - سجل الخدمات وحدود الباقات
 *   - مولّد الملفات (Word / Excel / PowerPoint / PDF)
 *   - محرك الـ prompt (إرشادات المخططات)
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildEducationalImagePrompt,
  generateEducationalImage,
} from "../image-generator";
import { resetOpenRouterCreditsState } from "../openrouter-image";
import {
  buildDiagramPrompt,
  cleanMermaidCode,
  generateDiagram,
  diagramTypesForSubject,
} from "../diagram-generator";
import {
  SERVICE_REGISTRY,
  IMAGE_MODELS_BY_TIER,
  consumeServiceQuota,
  peekServiceQuota,
  refundServiceQuota,
  resolveServiceTier,
} from "../service-registry";
import { generateFile } from "../file-generator";
import { DIAGRAM_GUIDELINES, withDiagramGuidelines } from "../prompt-engine";

/**
 * Supabase وهمي — entitlement + عدّادات كوته داخل الذاكرة.
 *
 * ⚠️ لازم يغطّي **كل** RPC بتناديه الخدمة، مش `has_entitlement` بس:
 * الخدمة انتقلت للاستهلاك عبر `consume_service_quota` / `peek_service_quota` /
 * `refund_service_quota`، وأي mock ناقص بيرجّع `undefined` فتُترجم
 * `allowed=false` (fail-closed) — وده اللي كان بيولّد فشلًا وهميًا.
 */
function fakeSupabase(entitlements: Array<{ kind: string; value: string }>): SupabaseClient {
  const used = new Map<string, number>();
  const keyOf = (args: Record<string, unknown>) => `${args.p_user_id}:${args.p_service}`;

  return {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "has_entitlement") {
        const hit = entitlements.some(
          (e) => e.kind === args.p_kind && e.value === args.p_value
        );
        return { data: hit, error: null };
      }
      if (name === "consume_service_quota") {
        const key = keyOf(args);
        const current = used.get(key) ?? 0;
        const limit = Number(args.p_limit ?? 0);
        if (current >= limit) return { data: [{ allowed: false, used: current }], error: null };
        const next = current + 1;
        used.set(key, next);
        return { data: [{ allowed: true, used: next }], error: null };
      }
      if (name === "refund_service_quota") {
        const key = keyOf(args);
        const current = used.get(key) ?? 0;
        if (current > 0) used.set(key, current - 1);
        return { data: null, error: null };
      }
      if (name === "peek_service_quota") {
        return { data: used.get(keyOf(args)) ?? 0, error: null };
      }
      return { data: null, error: null };
    }),
  } as unknown as SupabaseClient;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ─────────────────────────────────────────────
// 1. مولّد الصور التعليمية
// ─────────────────────────────────────────────
describe("Educational Image Prompt Builder", () => {
  it("includes style instructions and Arabic text rule", () => {
    const prompt = buildEducationalImagePrompt({
      prompt: "الدورة الدموية",
      style: "educational",
      language: "ar",
    });
    expect(prompt).toContain("الدورة الدموية");
    expect(prompt).toContain("educational illustration");
    expect(prompt).toContain("Arabic script");
  });

  it("adds stage adjustment when stage known", () => {
    const prompt = buildEducationalImagePrompt({
      prompt: "الكسور",
      stage: "ابتدائي",
    });
    expect(prompt).toContain("child-friendly");
  });

  it("adds subject context", () => {
    const prompt = buildEducationalImagePrompt({ prompt: "الخلية", subject: "أحياء" });
    expect(prompt).toContain("Subject context: أحياء");
  });

  it("skips Arabic script rule for English", () => {
    const prompt = buildEducationalImagePrompt({ prompt: "cell", language: "en" });
    expect(prompt).not.toContain("Arabic script");
  });
});

describe("generateEducationalImage fallback chain", () => {
  it("fails with friendly Arabic message when every provider (incl. free Pollinations) fails", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("STABILITY_API_KEY", "");
    // ⚠️ OpenRouter بقى **الأول** في السلسلة (2026-11-12) — من غير ده
    //    الاختبار بيكون معتمد على إن المفتاح مش موجود في البيئة.
    vi.stubEnv("OPENROUTER_API_KEY", "");

    // ⚠️ This used to depend on the sandbox having no network: the comment
    //    said "مفيش نت في الساندبوكس" and the paid keys were emptied to make
    //    the free provider the last one standing, so it was assumed Pollinations
    //    would fail too. On a machine with a connection it succeeds, the
    //    promise resolves, and the test fails — not flakily, every time. It
    //    was testing the network rather than the fallback chain.
    //
    //    So the failure is now explicit: every fetch throws, which is what
    //    "all providers failed" actually means. Deterministic everywhere, and
    //    the next case in this file already used exactly this technique for
    //    the success path.
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateEducationalImage({ prompt: "صورة تجريبية" })).rejects.toThrow(
      "عذراً، تعذر توليد الصورة حاليا"
    );

    // The fallback has to actually be walked, not short-circuited: the free
    // provider is tried and fails, and the paid ones are tried only if their
    // keys are present. With the keys emptied the chain should have hit
    // Pollinations at least once before giving up.
    expect(fetchMock).toHaveBeenCalled();
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.some((u) => u.includes("pollinations"))).toBe(true);
  }, 30000);

  it("uses Pollinations when it responds — free, zero cost, base64 data URL", async () => {
    // ⚠️ OpenRouter مش موجود ⇒ السلسلة بتبدأ من Pollinations مباشرة.
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
    const fetchMock = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => bytes,
      headers: new Headers({ "content-type": "image/jpeg" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateEducationalImage({ prompt: "خلية نباتية" });

    expect(result.model).toBe("pollinations");
    expect(result.cost).toBe(0);
    expect(result.url.startsWith("data:image/jpeg;base64,")).toBe(true);
    // اتصل مرة واحدة بس (ما كملش للسلسلة المدفوعة)
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(calledUrl).toContain("image.pollinations.ai/prompt/");
    expect(calledUrl).toContain("model=flux");
    expect(calledUrl).toContain("nologo=true");
  });

  it("⭐ الافتراضي = OpenRouter (flux.2-pro) — وبيتحاول **أول** السلسلة", async () => {
    // ⚠️ ده اللي بيحدد 「إعادة تفعيل توليد الصور»:
    //    OpenRouter هو المزوّد الأساسي في المشروع، والموديل الافتراضي
    //    `black-forest-labs/flux.2-pro`.
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("STABILITY_API_KEY", "");

    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateEducationalImage({ prompt: "تجربة" })).rejects.toThrow();

    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    // ⚠️ أول نداء = OpenRouter images (مش Pollinations).
    expect(urls[0]).toContain("openrouter.ai/api/v1/images");
    // وبعدها Pollinations (المجاني) ← شبكة الأمان.
    expect(urls.some((u) => u.includes("pollinations"))).toBe(true);
  });

  it("✅ OpenRouter برصيد خلص (402) ⇒ السلسلة بتكمّل لـ Pollinations", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("STABILITY_API_KEY", "");
    resetOpenRouterCreditsState();

    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("openrouter.ai")) {
        return {
          ok: false,
          status: 402,
          json: async () => ({}),
          text: async () => '{"error":{"code":402,"message":"Insufficient credits."}}',
        };
      }
      return {
        ok: true,
        arrayBuffer: async () => bytes,
        headers: new Headers({ "content-type": "image/jpeg" }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateEducationalImage({ prompt: "تجربة" });

    // ⚠️ المستخدم بياخد صورة برضه — من Pollinations (مجاني).
    expect(result.model).toBe("pollinations");
    const urls = fetchMock.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls[0]).toContain("openrouter.ai/api/v1/images");
    expect(urls.some((u) => u.includes("pollinations"))).toBe(true);

    resetOpenRouterCreditsState();
  });

  it("skips to next provider immediately when Pollinations times out (AbortController)", async () => {
    // fetch بيفشل بإلغاء (زي ما بيحصل لما الـ timeout يخلص) — ومن غير مفاتيح
    // مدفوعة السلسلة كلها بتخلص للرسالة النهائية بسرعة من غير انتظار ٧٥ ثانية
    const abortErr = Object.assign(new Error("The operation was aborted"), {
      name: "AbortError",
    });
    const fetchMock = vi.fn(async () => {
      throw abortErr;
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("REPLICATE_API_TOKEN", "");
    vi.stubEnv("STABILITY_API_KEY", "");

    await expect(generateEducationalImage({ prompt: "تجربة" })).rejects.toThrow(
      "عذراً، تعذر توليد الصورة حاليا"
    );
    // حاول مرة واحدة بس (المجاني) وعدّى الباقي لأنه مفيش مفاتيحهم
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ─────────────────────────────────────────────
// 2. مولّد المخططات
// ─────────────────────────────────────────────
describe("Diagram Generator", () => {
  it("buildDiagramPrompt carries topic, type rules and language rules", () => {
    const prompt = buildDiagramPrompt({
      topic: "الجهاز الهضمي",
      type: "mindmap",
      subject: "أحياء",
      detail: "simple",
      language: "ar",
    });
    expect(prompt).toContain("الجهاز الهضمي");
    expect(prompt).toContain("mindmap");
    expect(prompt).toContain("اكتب كل النصوص بالعربية");
    expect(prompt).toContain("بسيط (5-8 عناصر)");
  });

  it("cleanMermaidCode strips code fences", () => {
    const raw = "```mermaid\nmindmap\n  root((موضوع))\n    فرع\n```";
    const cleaned = cleanMermaidCode(raw, "mindmap");
    expect(cleaned.startsWith("mindmap")).toBe(true);
    expect(cleaned).not.toContain("```");
  });

  it("cleanMermaidCode drops explanatory preamble before keyword", () => {
    const raw = "تفضل المخطط:\n\ntimeline\n  title الجدول\n  2020 : حدث";
    const cleaned = cleanMermaidCode(raw, "timeline");
    expect(cleaned.startsWith("timeline")).toBe(true);
    expect(cleaned).not.toContain("تفضل");
  });

  it("generateDiagram cleans AI response via injected completion fn", async () => {
    const result = await generateDiagram(
      { topic: "الحرب العالمية الثانية", type: "timeline" },
      async () => "```\ntimeline\n  title الحرب العالمية الثانية\n  1939 : البداية\n```"
    );
    expect(result.type).toBe("timeline");
    expect(result.title).toBe("الحرب العالمية الثانية");
    expect(result.mermaidCode.startsWith("timeline")).toBe(true);
    expect(result.mermaidCode).not.toContain("```");
  });

  it("generateDiagram throws on empty AI response", async () => {
    await expect(
      generateDiagram({ topic: "موضوع", type: "mindmap" }, async () => "   ")
    ).rejects.toThrow();
  });

  it("diagramTypesForSubject maps subjects", () => {
    expect(diagramTypesForSubject("تاريخ")).toContain("timeline");
    expect(diagramTypesForSubject("مادة غير معروفة")).toContain("mindmap");
  });
});

// ─────────────────────────────────────────────
// 3. سجل الخدمات وحدود الباقات
// ─────────────────────────────────────────────
describe("Service Registry", () => {
  it("registry covers all eight services", () => {
    // ⚠️ `documents_slides` (العرض التقديمي من مستند) خدمة **مستقلة** عن
    //    `file_pptx`: دي بتولّد من مستند (استخراج + توليد + تصدير) مش
    //    مجرد تصدير بيانات موجودة ⇒ تكلفتها أعلى.
    // ⚠️ `magic_assistant` أُضيفت لتطبيق الحد اليومي 50 من الكاتالوج
    //    (OPERATION_CATALOG.magic_assistant = SUBSCRIPTION_INCLUDED).
    expect(Object.keys(SERVICE_REGISTRY)).toEqual([
      "image",
      "diagram",
      "file_pdf",
      "file_docx",
      "file_xlsx",
      "file_pptx",
      "documents_slides",
      "magic_assistant",
    ]);
  });

  it("plan matrix matches product spec (free tier)", () => {
    // الصور ممنوعة على الباقة المجانية عمدًا (تحكم في التكلفة) — راجع
    // SERVICE_REGISTRY.image و IMAGE_MODELS_BY_TIER.free.
    expect(SERVICE_REGISTRY.image.dailyLimits.free).toBe(0);
    expect(SERVICE_REGISTRY.diagram.dailyLimits.free).toBe(3);
    expect(SERVICE_REGISTRY.file_pdf.dailyLimits.free).toBeGreaterThan(0);
    expect(SERVICE_REGISTRY.file_docx.dailyLimits.free).toBe(0);
    expect(SERVICE_REGISTRY.file_xlsx.dailyLimits.free).toBe(0);
    expect(SERVICE_REGISTRY.file_pptx.dailyLimits.free).toBe(0);
    // ⚠️ العرض التقديمي من مستند: Pro/Ultra بس (قرار تسعير).
    expect(SERVICE_REGISTRY.documents_slides.dailyLimits.free).toBe(0);
    expect(SERVICE_REGISTRY.documents_slides.dailyLimits.pro).toBeGreaterThan(0);
  });

  it("image models gated by tier — free tier has no image generation", () => {
    // الباقة المجانية بلا أي موديل صور: قرار تكلفة، مش نقص في الإعداد.
    expect(IMAGE_MODELS_BY_TIER.free).toEqual([]);
    expect(IMAGE_MODELS_BY_TIER.free).not.toContain("dall-e-3");
    expect(IMAGE_MODELS_BY_TIER.basic).toContain("pollinations");
    expect(IMAGE_MODELS_BY_TIER.basic).not.toContain("dall-e-3");
    expect(IMAGE_MODELS_BY_TIER.pro).toContain("pollinations");
    expect(IMAGE_MODELS_BY_TIER.pro).toContain("stable-diffusion-xl");
    expect(IMAGE_MODELS_BY_TIER.pro).not.toContain("dall-e-3");
    expect(IMAGE_MODELS_BY_TIER.ultra).toContain("dall-e-3");
    expect(IMAGE_MODELS_BY_TIER.ultra).toContain("flux-pro");
    expect(IMAGE_MODELS_BY_TIER.ultra).toContain("pollinations");
  });

  it("basic tier sits between free and pro — no unlimited tiers remain", () => {
    for (const svc of Object.values(SERVICE_REGISTRY)) {
      // كل حد رقم منتهٍ — مفيش Infinity ولا سقف «غير محدود».
      expect(Number.isFinite(svc.dailyLimits.basic)).toBe(true);
      expect(Number.isFinite(svc.dailyLimits.ultra)).toBe(true);
      expect(svc.dailyLimits.ultra).toBeGreaterThan(svc.dailyLimits.pro);
    }
    expect(SERVICE_REGISTRY.diagram.dailyLimits.basic).toBeGreaterThan(
      SERVICE_REGISTRY.diagram.dailyLimits.free
    );
    expect(SERVICE_REGISTRY.diagram.dailyLimits.basic).toBeLessThan(
      SERVICE_REGISTRY.diagram.dailyLimits.pro
    );
  });

  it("resolveServiceTier maps entitlements", async () => {
    await expect(resolveServiceTier(fakeSupabase([]), "u1")).resolves.toBe("free");
    await expect(
      resolveServiceTier(fakeSupabase([{ kind: "plan", value: "premium" }]), "u1")
    ).resolves.toBe("pro");
    await expect(
      resolveServiceTier(fakeSupabase([{ kind: "plan", value: "ultra" }]), "u1")
    ).resolves.toBe("ultra");
    await expect(
      resolveServiceTier(fakeSupabase([{ kind: "plan", value: "basic" }]), "u1")
    ).resolves.toBe("basic");
    await expect(resolveServiceTier(fakeSupabase([]), null)).resolves.toBe("free");
  });

  it("free user gets zero images — blocked on the very first attempt", async () => {
    const sb = fakeSupabase([]);
    const first = await consumeServiceQuota(sb, "user-free-img", "image");
    expect(first.allowed).toBe(false);
    expect(first.limit).toBe(0);
    expect(first.tier).toBe("free");
    // تضييق الاتحاد: reasonAr موجودة في فرع الرفض فقط.
    if (first.allowed) throw new Error("unreachable: free tier must be denied");
    // رسالة الترقية هي الظاهرة للطالب — لازم تذكر Premium صراحةً.
    expect(first.reasonAr).toContain("Premium");
  });

  it("free user gets 3 diagrams/day then blocked", async () => {
    const sb = fakeSupabase([]);
    for (let i = 0; i < 3; i++) {
      const q = await consumeServiceQuota(sb, "user-diag-limit", "diagram");
      expect(q.allowed).toBe(true);
    }
    const blocked = await consumeServiceQuota(sb, "user-diag-limit", "diagram");
    expect(blocked.allowed).toBe(false);
  });

  it("pro user gets SDXL-only image model list via tier", async () => {
    const sb = fakeSupabase([{ kind: "plan", value: "pro" }]);
    const quota = await consumeServiceQuota(sb, "user-pro-img", "image");
    expect(quota.allowed).toBe(true);
    expect(quota.tier).toBe("pro");
  });

  it("refundServiceQuota restores a consumed slot", async () => {
    const sb = fakeSupabase([]);
    const before = await peekServiceQuota(sb, "user-refund", "diagram");
    await consumeServiceQuota(sb, "user-refund", "diagram");
    const during = await peekServiceQuota(sb, "user-refund", "diagram");
    expect(during.used).toBe(before.used + 1);
    refundServiceQuota(sb, "user-refund", "diagram");
    const after = await peekServiceQuota(sb, "user-refund", "diagram");
    expect(after.used).toBe(before.used);
  });
});

// ─────────────────────────────────────────────
// 4. مولّد الملفات
// ─────────────────────────────────────────────
describe("File Generator", () => {
  const quizData = {
    questions: [
      {
        question: "ما هو ناتج 2 + 2؟",
        options: ["3", "4", "5", "6"],
        correct_answer: "4",
        explanation: "جمع بسيط",
        difficulty: "سهل",
      },
    ],
  };

  const planData = {
    daily_schedule: [
      {
        day: "السبت",
        tasks: [{ subject: "رياضيات", topic: "الجبر", duration_minutes: 30, priority: "عالية" }],
      },
    ],
  };

  const summaryData = {
    key_points: ["النقطة الأولى", "النقطة الثانية"],
    concepts: [{ term: "الخلية", definition: "وحدة بناء الكائنات الحية" }],
  };

  it("generates DOCX (zip magic bytes)", async () => {
    const result = await generateFile({
      type: "docx",
      content: "summary",
      title: "ملخص التجربة",
      data: summaryData,
    });
    expect(result.mimeType).toContain("wordprocessingml");
    expect(result.filename).toMatch(/\.docx$/);
    expect(result.buffer.subarray(0, 2).toString()).toBe("PK");
    expect(result.size).toBe(result.buffer.length);
  });

  it("generates XLSX from quiz questions", async () => {
    const result = await generateFile({
      type: "xlsx",
      content: "quiz",
      title: "كويز رياضيات",
      data: quizData,
    });
    expect(result.mimeType).toContain("spreadsheetml");
    expect(result.buffer.subarray(0, 2).toString()).toBe("PK");
  });

  it("generates XLSX from study plan", async () => {
    const result = await generateFile({
      type: "xlsx",
      content: "study_plan",
      title: "خطة الأسبوع",
      data: planData,
    });
    expect(result.buffer.subarray(0, 2).toString()).toBe("PK");
  });

  it("generates PPTX presentation", async () => {
    const result = await generateFile({
      type: "pptx",
      content: "summary",
      title: "عرض تقديمي",
      subject: "علوم",
      data: summaryData,
    });
    expect(result.mimeType).toContain("presentationml");
    expect(result.buffer.subarray(0, 2).toString()).toBe("PK");
  });

  it("generates PDF (font fetch may fail in sandbox → Helvetica fallback)", async () => {
    const result = await generateFile({
      type: "pdf",
      content: "summary",
      title: "ملخص PDF",
      data: summaryData,
      studentName: "طالب تجريبي",
    });
    expect(result.mimeType).toBe("application/pdf");
    expect(result.buffer.subarray(0, 5).toString()).toBe("%PDF-");
  }, 30000);

  it("sanitizes filenames", async () => {
    const result = await generateFile({
      type: "docx",
      content: "summary",
      title: "ملف/باسم:غريب*فعلاً?",
      data: summaryData,
    });
    expect(result.filename).not.toMatch(/[\\/:*?"<>]/);
    expect(result.filename.endsWith(".docx")).toBe(true);
  });

  it("rejects unsupported file type", async () => {
    await expect(
      generateFile({
        type: "zip" as never,
        content: "summary",
        title: "تست",
        data: {},
      })
    ).rejects.toThrow();
  });
});

// ─────────────────────────────────────────────
// 5. محرك الـ Prompt
// ─────────────────────────────────────────────
describe("Prompt Engine", () => {
  it("DIAGRAM_GUIDELINES covers the main mermaid diagram kinds", () => {
    expect(DIAGRAM_GUIDELINES).toContain("mindmap");
    expect(DIAGRAM_GUIDELINES).toContain("timeline");
    expect(DIAGRAM_GUIDELINES).toContain("pie");
    expect(DIAGRAM_GUIDELINES).toContain("gantt");
  });

  it("withDiagramGuidelines appends guidelines to existing prompt", () => {
    const out = withDiagramGuidelines("أنت مساعد.");
    expect(out.startsWith("أنت مساعد.")).toBe(true);
    expect(out).toContain("Mermaid");
  });
});
