/**
 * 🧾 Phase A.1 — اختبارات تصلّب القياس المظلي (سيناريوهات المسارات)
 *
 * ═══ ما يُثبته ═══
 *   - مزوّد مدفوع فاشل ثم fallback ناجح ⇒ حدث لكل محاولة، والفشل
 *     بلا تكلفة (no-evidence) والنجاح المقاس فقط له تقدير.
 *   - فشل كل المزوّدين ⇒ أحداث فشل فقط، بلا أي تكلفة مفترضة.
 *   - تكرار الطلب نفسه ⇒ لا مضاعفة (idempotency server-side).
 *   - محاولات متزامنة مستقلة ⇒ كلها تُقاس بمفاتيح مختلفة.
 *   - الزوار (userId=null) يُقاسون.
 *   - غياب المدة ⇒ unmeasured وليس صفرًا.
 *   - 🛡️ لا reserve/settle/refund إطلاقًا (صفر RPC في كل الاختبارات).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* ── عميل Supabase مزيف (نفس نمط shadow-meter.test.ts) ── */
const fromMock = vi.fn();
const upsertMock = vi.fn();
const rpcMock = vi.fn();
const fromResult = { data: null, error: null as { code?: string; message?: string } | null };

fromMock.mockReturnValue({ upsert: upsertMock });
upsertMock.mockResolvedValue(fromResult);

let serviceConfigured = true;

vi.mock("@/lib/supabase/admin", () => ({
  isServiceKeyConfigured: () => serviceConfigured,
  createServiceClient: () => ({ from: fromMock, rpc: rpcMock }),
}));

import { __resetUsageClientForTests } from "../usage-accounting";
import { generateEducationalImage } from "../image-generator";
import type { ShadowMeterContext } from "../shadow-meter";

function rows(): Record<string, unknown>[] {
  return upsertMock.mock.calls.map((c) => c[0] as Record<string, unknown>);
}

function metaOf(row: Record<string, unknown>): Record<string, unknown> {
  return (row.metadata ?? {}) as Record<string, unknown>;
}

/** سياق قياس ثابت لطلب منطقي واحد. */
const CTX: ShadowMeterContext = {
  userId: "user-a",
  operationId: "op-x",
  idempotencyKey: "img-key-1",
};

/* ── أدوات شبكة مزيفة ── */
function jsonError(status: number, body: string): Response {
  return {
    ok: false,
    status,
    text: async () => body,
    json: async () => ({ error: body }),
  } as unknown as Response;
}

function imageResponse(): Response {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).buffer;
  return {
    ok: true,
    status: 200,
    headers: { get: () => "image/png" },
    arrayBuffer: async () => bytes,
  } as unknown as Response;
}

beforeEach(() => {
  vi.clearAllMocks();
  serviceConfigured = true;
  __resetUsageClientForTests();
  vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("REPLICATE_API_TOKEN", "");
  vi.stubEnv("STABILITY_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/* ═════ فشل مزوّد مدفوع ثم نجاح الـfallback ═════ */

describe("generateEducationalImage metering — fallback tracking", () => {
  it("failed paid provider (OpenRouter) ثم نجاح Pollinations ⇒ حدث لكل محاولة", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openrouter.ai")) return jsonError(500, "internal error");
      if (url.includes("image.pollinations.ai")) return imageResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateEducationalImage({
      prompt: "خلية نبات",
      model: "openrouter-flux",
      size: "1024x1024",
      metering: CTX,
    });

    expect(result.model).toBeTruthy();

    const all = rows();
    expect(all.length).toBe(3); // flux فشل + seedream فشل (نفس المفتاح) + pollinations نجح

    // نفس هوية الطلب المنطقي، أرقام محاولات متزايدة
    expect(all.every((r) => r.idempotency_key === CTX.idempotencyKey)).toBe(true);
    expect(all.every((r) => r.user_id === CTX.userId)).toBe(true);
    expect(all.map((r) => r.attempt_no)).toEqual([0, 1, 2]);
    expect(all.map((r) => r.provider)).toEqual(["openrouter", "openrouter", "pollinations"]);

    // المحاولات الفاشلة: بلا تكلفة ولا صفر — no-evidence
    for (const failed of all.slice(0, 2)) {
      expect(failed.status).toBe("error");
      expect(failed.units).toBe(0);
      const meta = metaOf(failed);
      expect(meta.cost_status).toBe("no-evidence");
      expect(meta.cost_usd_est).toBeUndefined();
      expect(meta.units_status).toBe("failed");
    }

    // المحاولة الناجحة: مُقاسة، وتكلفة Pollinations مُدعّمة ⇒ unknown وليست صفرًا
    const ok = all[2];
    expect(ok.status).toBe("completed");
    expect(ok.units).toBe(1);
    const okMeta = metaOf(ok);
    expect(okMeta.units_status).toBe("measured");
    expect(okMeta.cost_status).toBe("unknown");
    expect(okMeta.cost_usd_est).toBeUndefined();
    expect(okMeta.rate_basis).toBe("subsidized-free-tier");
  });

  it("🛡️ فشل كل المزوّدين ⇒ أحداث فشل فقط + الاستثناء يصل للمستدعي كما كان", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      generateEducationalImage({
        prompt: "خلية نبات",
        model: "openrouter-flux",
        size: "1024x1024",
        metering: CTX,
      }),
    ).rejects.toThrow("عذراً، تعذر توليد الصورة");

    const all = rows();
    // flux + seedream + pollinations فقط (الباقي بلا مفاتيح ⇒ لا محاولة ولا حدث)
    expect(all.length).toBe(3);
    expect(all.every((r) => r.status === "error")).toBe(true);
    expect(all.every((r) => metaOf(r).cost_status === "no-evidence")).toBe(true);
    // مافيش أي تكلفة مقدَّرة على فشل — ولا صفر
    expect(all.every((r) => metaOf(r).cost_usd_est === undefined)).toBe(true);
  });

  it("OpenRouter ناجح يُسجّل التكلفة الفعلية (cost_usd_actual) منفصلة عن التقدير", async () => {
    const actualCost = 0.0315;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openrouter.ai")) {
        const b64 = Buffer.from("fake-image").toString("base64");
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ b64_json: b64 }], usage: { cost: actualCost } }),
        } as unknown as Response;
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await generateEducationalImage({
      prompt: "خريطة مصر",
      model: "openrouter-flux",
      size: "1024x1024",
      metering: CTX,
    });

    const all = rows();
    expect(all.length).toBe(1);
    const meta = metaOf(all[0]);
    expect(meta.cost_status).toBe("estimated");
    // التقدير من السجل
    expect(meta.cost_usd_est).toBeCloseTo(0.0315, 6);
    // الفعلية من المزوّد — منفصلة تمامًا
    expect(meta.cost_usd_actual).toBeCloseTo(actualCost, 6);
  });
});

/* ═════ عدم مضاعفة القياس والتزامن ═════ */

describe("عدم مضاعفة القياس", () => {
  it("تكرار الطلب نفسه (نفس المفتاح والمحاولة) ⇒ upsert idempotent — لا صفوف مضاعفة على السيرفر", async () => {
    const event = {
      ctx: CTX,
      feature: "stt" as const,
      unit: "audio_seconds" as const,
      units: 120,
      attemptNo: 0,
      provider: "assemblyai",
      model: "assemblyai",
    };
    // إعادة تنفيذ الطلب مرتين (نفس الهوية)
    const { recordShadowUsage } = await import("../shadow-meter");
    await recordShadowUsage(event);
    await recordShadowUsage(event);

    expect(upsertMock).toHaveBeenCalledTimes(2);
    const options = upsertMock.mock.calls[0][1] as { onConflict?: string; ignoreDuplicates?: boolean };
    expect(options.onConflict).toBe("user_id,idempotency_key,attempt_no");
    expect(options.ignoreDuplicates).toBe(true);
    // السطران المتطابقان (نفس user/key/attempt) ⇒ السيرفر يخفي الثاني
    const all = rows();
    const identity = all.map((r) => `${r.user_id}:${r.idempotency_key}:${r.attempt_no}`);
    expect(identity[0]).toBe(identity[1]); // متطابقان ⇒ dedup على مستوى القاعدة
    expect(new Set(identity).size).toBe(1); // هوية واحدة فقط — لا مضاعفة منطقية
  });

  it("محاولات متزامنة مستقلة (طلبات مختلفة) ⇒ كلها تُقاس بمفاتيح مختلفة", async () => {
    const { recordShadowUsage } = await import("../shadow-meter");
    await Promise.all(
      [1, 2, 3, 4].map((i) =>
        recordShadowUsage({
          ctx: { userId: `user-${i}`, idempotencyKey: `key-${i}` },
          feature: "stt",
          unit: "audio_seconds",
          units: 60,
          attemptNo: 0,
          provider: "assemblyai",
          model: "assemblyai",
        }),
      ),
    );
    const all = rows();
    expect(all.length).toBe(4);
    const keys = all.map((r) => r.idempotency_key);
    expect(new Set(keys).size).toBe(4);
    // كل حدث مُقدَّر (سعر AssemblyAI مؤكد)
    expect(all.every((r) => metaOf(r).cost_status === "estimated")).toBe(true);
  });

  it("الزوار (userId=null) يُقاسون عبر سلسلة fallback كاملة", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openrouter.ai")) return jsonError(503, "down");
      if (url.includes("image.pollinations.ai")) return imageResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await generateEducationalImage({
      prompt: "صورة للزوار",
      model: "openrouter-flux",
      size: "1024x1024",
      metering: { userId: null, idempotencyKey: "guest-key-1" },
    });

    const all = rows();
    expect(all.length).toBe(3);
    expect(all.every((r) => r.user_id === null)).toBe(true);
    expect(all.every((r) => r.idempotency_key === "guest-key-1")).toBe(true);
  });
});

/* ═════ تصنيف الاستخدام غير المقاس ═════ */

describe("unmeasured ≠ صفر", () => {
  it("نجاح بلا قياس وحدات من المزوّد ⇒ units_status=unmeasured والتكلفة unknown", async () => {
    const { recordShadowUsage } = await import("../shadow-meter");
    // محاكاة STT ناجح لكن المزوّد لم يُرجع مدة (ElevenLabs بلا كلمات)
    await recordShadowUsage({
      ctx: CTX,
      feature: "stt",
      unit: "audio_seconds",
      units: 0,
      provider: "elevenlabs",
      model: "scribe_v2",
      status: "completed",
    });
    const meta = metaOf(rows()[0]);
    expect(meta.units_status).toBe("unmeasured");
    expect(meta.cost_status).toBe("unknown");
    expect(meta.cost_usd_est).toBeUndefined();
  });

  it("سعر مجهول مع وحدات مقاسة ⇒ measured + unknown (لا يُختلق سعر)", async () => {
    const { recordShadowUsage } = await import("../shadow-meter");
    await recordShadowUsage({
      ctx: CTX,
      feature: "ocr",
      unit: "pages",
      units: 6,
      provider: "some-new-provider",
      model: "engine-9",
    });
    const meta = metaOf(rows()[0]);
    expect(meta.units_status).toBe("measured");
    expect(meta.cost_status).toBe("unknown");
    expect(meta.cost_usd_est).toBeUndefined();
  });
});

/* ═════ درع شامل: لا مساس بالمحاسبة ═════ */

describe("🛡️ لا reserve/settle/refund إطلاقًا (كل اختبارات التصلّب)", () => {
  afterEach(() => {
    expect(rpcMock).not.toHaveBeenCalled();
    // الـfrom استُخدم لجدول واحد فقط — بلا ledger
    const tables = fromMock.mock.calls.map((c) => c[0]);
    expect(tables.every((t) => t === "ai_usage_events")).toBe(true);
  });

  it("فشل قاعدة البيانات أثناء سلسلة الصور لا يرمي ولا يحاسب", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openrouter.ai")) return jsonError(500, "err");
      if (url.includes("image.pollinations.ai")) return imageResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    upsertMock.mockRejectedValue(new Error("db connection lost"));
    serviceConfigured = true;

    // نجاح التوليد رغم فشل القياس — القياس fire-and-forget
    const result = await generateEducationalImage({
      prompt: "اختبار",
      model: "openrouter-flux",
      size: "1024x1024",
      metering: CTX,
    });
    expect(result.model).toBeTruthy();
  });

  it("غياب مفتاح القياس (metering undefined) ⇒ سلوك الخدمة سليم بلا أحداث", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("openrouter.ai")) return jsonError(500, "err");
      if (url.includes("image.pollinations.ai")) return imageResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateEducationalImage({ prompt: "بلا قياس", model: "openrouter-flux" });
    expect(result.model).toBeTruthy();
    expect(upsertMock).not.toHaveBeenCalled();
  });
});
