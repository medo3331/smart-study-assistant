/**
 * 🧾 اختبار القياس المظلي (Phase A — Shadow Metering)
 *
 * ═══ أهم ما يُثبته ═══
 *   1. القياس **قياس فقط**: لا يمس الـledger، لا يرسل RPC، لا يعدّل رصيدًا.
 *   2. **عدم تكرار القياس**: نفس (user, key, attempt_no) = إدراج واحد.
 *   3. **دقة الوحدات والتكلفة**: سعر مؤكد → تكلفة صحيحة؛ سعر مجهول →
 *      `null` (**ليس صفرًا أبدًا**).
 *   4. **فشل القياس لا يعطل الخدمة**: DB غير متاح ⇒ لا استثناء.
 *   5. الـmetadata تحمل لقطة التكلفة (pricing_version + cost) وتُعقَّم
 *      من أي محتوى حساس.
 *   6. Fallback tracking: كل محاولة مزوّد = حدث مستقل بنفس المفتاح.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

/* ── عميل Supabase مزيف (نفس نمط usage-accounting.test.ts) ── */
const fromMock = vi.fn();
const upsertMock = vi.fn();
const rpcMock = vi.fn();
const fromResult = { data: null, error: null as { code?: string; message?: string } | null };

fromMock.mockReturnValue({ upsert: upsertMock });
upsertMock.mockResolvedValue(fromResult);

let serviceConfigured = true;
let serviceClientThrows = false;

vi.mock("@/lib/supabase/admin", () => ({
  isServiceKeyConfigured: () => serviceConfigured,
  createServiceClient: () => {
    if (serviceClientThrows) throw new Error("no service key configured");
    return { from: fromMock, rpc: rpcMock };
  },
}));

import { __resetUsageClientForTests } from "../usage-accounting";
import {
  estimateCostUsd,
  recordShadowUsage,
  PROVIDER_RATE_REGISTRY,
  SHADOW_PRICING_VERSION,
  type ShadowMeterContext,
} from "../shadow-meter";

function lastRow(): Record<string, unknown> {
  return (upsertMock.mock.calls.at(-1)?.[0] ?? {}) as Record<string, unknown>;
}

const CTX: ShadowMeterContext = {
  userId: "u1",
  operationId: "op-1",
  idempotencyKey: "shadow-key-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  serviceConfigured = true;
  serviceClientThrows = false;
  __resetUsageClientForTests();
});

/* ═══════════════ سجل الأسعار وتقدير التكلفة ═══════════════ */

describe("estimateCostUsd — السعر المجهول ليس صفرًا", () => {
  it("سعر ElevenLabs multilingual مؤكد: 1000 حرف = $0.08", () => {
    const est = estimateCostUsd("elevenlabs", "eleven_multilingual_v2", "chars", 1000);
    expect(est.costUsd).toBeCloseTo(0.08, 6);
    expect(est.verified).toBe(true);
    expect(est.rateKey).toBe("elevenlabs:eleven_multilingual_v2");
    expect(est.pricingVersion).toBe(SHADOW_PRICING_VERSION);
  });

  it("سعر AssemblyAI: 90 ثانية = $0.00375", () => {
    const est = estimateCostUsd("assemblyai", "assemblyai", "audio_seconds", 90);
    expect(est.costUsd).toBeCloseTo(0.00375, 8);
    expect(est.verified).toBe(true);
  });

  it("سعر Tavily: 2 كريدت advanced = $0.016", () => {
    const est = estimateCostUsd("tavily", null, "tavily_credits", 2);
    expect(est.costUsd).toBeCloseTo(0.016, 8);
  });

  it("موديل مجهول → costUsd = null وليس 0", () => {
    const est = estimateCostUsd("openrouter", "openrouter-seedream", "images", 1);
    expect(est.costUsd).toBeNull();
    expect(est.costUsd).not.toBe(0);
    expect(est.verified).toBe(false);
  });

  it("مزوّد مدعّم (free tier) → costUsd = null مع rate_basis subsidized", () => {
    const est = estimateCostUsd("groq", "whisper-large-v3-turbo", "audio_seconds", 600);
    expect(est.costUsd).toBeNull();
    expect(est.rateBasis).toBe("subsidized-free-tier");
  });

  it("OCR.space مجهول بالكامل → null (لا نختلق سعر صفحة)", () => {
    const est = estimateCostUsd("ocr.space", "engine-1", "pages", 6);
    expect(est.costUsd).toBeNull();
    expect(est.rateBasis).toBe("unknown");
  });

  it("وحدة غير مطابقة (تسعير chars لوحدات audio) → null", () => {
    const est = estimateCostUsd("elevenlabs", "eleven_multilingual_v2", "audio_seconds", 60);
    expect(est.costUsd).toBeNull();
  });

  it("وحدات غير صالحة (0/سالب/NaN) → null", () => {
    expect(estimateCostUsd("tavily", null, "tavily_credits", 0).costUsd).toBeNull();
    expect(estimateCostUsd("tavily", null, "tavily_credits", -5).costUsd).toBeNull();
    expect(estimateCostUsd("tavily", null, "tavily_credits", Number.NaN).costUsd).toBeNull();
  });

  it("كل مدخل في السجل له مصدر + تاريخ سريان (أو unknown صريح)", () => {
    for (const entry of PROVIDER_RATE_REGISTRY) {
      if (entry.rateBasis === "unknown") {
        expect(entry.sourceUrl === null || typeof entry.sourceUrl === "string").toBe(true);
      } else {
        expect(entry.sourceUrl).toBeTruthy();
        expect(entry.effectiveDate).toBeTruthy();
      }
    }
  });
});

/* ═══════════════ التسجيل المظلي ═══════════════ */

describe("recordShadowUsage — قياس فقط، بلا أي تأثير مالي", () => {
  it("يكتب في ai_usage_events فقط — لا RPC ولا أي جدول آخر (لا ledger)", async () => {
    await recordShadowUsage({
      ctx: CTX,
      feature: "stt",
      unit: "audio_seconds",
      units: 120,
      provider: "assemblyai",
      model: "assemblyai",
    });
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(fromMock).toHaveBeenCalledWith("ai_usage_events");
    // 🛡️ دليل عدم المساس بالأرصدة: صفر استدعاءات RPC (reserve/settle/refund كلها RPC).
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("يحمل لقطة التكلفة: pricing_version + cost_usd_est + cost_verified", async () => {
    await recordShadowUsage({
      ctx: CTX,
      feature: "tts",
      unit: "chars",
      units: 1000,
      provider: "elevenlabs",
      model: "eleven_multilingual_v2",
    });
    const row = lastRow();
    const meta = row.metadata as Record<string, unknown>;
    expect(meta.shadow).toBe(true);
    expect(meta.pricing_version).toBe(SHADOW_PRICING_VERSION);
    expect(meta.unit).toBe("chars");
    expect(meta.cost_usd_est).toBeCloseTo(0.08, 6);
    expect(meta.cost_verified).toBe(true);
    expect(meta.rate_key).toBe("elevenlabs:eleven_multilingual_v2");
  });

  it("سعر مجهول ⇒ المفتاح يُحذف من الـmetadata (مفقود = NULL في Postgres لتقرير التكلفة) — لا يُسجَّل صفر", async () => {
    await recordShadowUsage({
      ctx: CTX,
      feature: "ocr",
      unit: "pages",
      units: 6,
      provider: "ocr.space",
      model: "engine-1",
    });
    const meta = lastRow().metadata as Record<string, unknown>;
    // ⚠️ الـsanitizer يحذف القيم null — المفتاح الغائب يُقرأ NULL في
    //   Postgres (fetchShadowCostSummary يعتمد metadata->>'cost_usd_est'
    //   IS NULL) — المهم: **لا قيمة 0** إطلاقًا.
    expect(meta.cost_usd_est).toBeUndefined();
    expect("cost_usd_est" in meta ? meta.cost_usd_est : null).not.toBe(0);
    expect(meta.rate_basis).toBe("unknown");
  });

  it("fallback tracking: نفس المفتاح + attemptNo متزايد = حدثان مستقلان", async () => {
    await recordShadowUsage({
      ctx: CTX,
      feature: "image_gen",
      unit: "images",
      units: 1,
      attemptNo: 0,
      provider: "openrouter",
      model: "openrouter-flux",
    });
    await recordShadowUsage({
      ctx: CTX,
      feature: "image_gen",
      unit: "images",
      units: 1,
      attemptNo: 1,
      provider: "pollinations",
      model: null,
      status: "error",
    });
    expect(upsertMock).toHaveBeenCalledTimes(2);
    const first = upsertMock.mock.calls[0][0] as Record<string, unknown>;
    const second = upsertMock.mock.calls[1][0] as Record<string, unknown>;
    // نفس هوية الطلب المنطقي
    expect(first.idempotency_key).toBe(second.idempotency_key);
    expect(first.user_id).toBe(second.user_id);
    // محاولتان مختلفتان
    expect(first.attempt_no).toBe(0);
    expect(second.attempt_no).toBe(1);
    expect(first.provider).toBe("openrouter");
    expect(second.provider).toBe("pollinations");
  });

  it("عدم تكرار القياس: upsert بـ onConflict (user_id, idempotency_key, attempt_no) + ignoreDuplicates", async () => {
    for (let i = 0; i < 3; i++) {
      await recordShadowUsage({
        ctx: CTX,
        feature: "stt",
        unit: "audio_seconds",
        units: 60,
        attemptNo: 0,
        provider: "assemblyai",
        model: "assemblyai",
      });
    }
    expect(upsertMock).toHaveBeenCalledTimes(3);
    const options = upsertMock.mock.calls[0][1] as { onConflict?: string; ignoreDuplicates?: boolean };
    expect(options.onConflict).toBe("user_id,idempotency_key,attempt_no");
    expect(options.ignoreDuplicates).toBe(true);
  });

  it("الزائر (userId null) يُقاس بلا نسبة لحساب", async () => {
    await recordShadowUsage({
      ctx: { userId: null, idempotencyKey: "guest-key" },
      feature: "stt",
      unit: "audio_seconds",
      units: 30,
      provider: "assemblyai",
      model: "assemblyai",
    });
    expect(lastRow().user_id).toBeNull();
  });

  it("🛡️ فشل القياس (DB غير متاح) لا يرمي استثناء — الخدمة تكمل", async () => {
    serviceConfigured = false;
    await expect(
      recordShadowUsage({
        ctx: CTX,
        feature: "stt",
        unit: "audio_seconds",
        units: 60,
        provider: "assemblyai",
        model: "assemblyai",
      }),
    ).resolves.toBeUndefined();
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("🛡️ فشل الـinsert (خطأ DB) لا يرمي استثناء", async () => {
    upsertMock.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "db down" } });
    await expect(
      recordShadowUsage({
        ctx: CTX,
        feature: "stt",
        unit: "audio_seconds",
        units: 60,
        provider: "assemblyai",
        model: "assemblyai",
      }),
    ).resolves.toBeUndefined();
  });

  it("🛡️ عميل service-role يرمي استثناء ⇒ لا استثناء يصل للمستدعي", async () => {
    serviceClientThrows = true;
    await expect(
      recordShadowUsage({
        ctx: CTX,
        feature: "tts",
        unit: "chars",
        units: 100,
        provider: "elevenlabs",
        model: "eleven_multilingual_v2",
      }),
    ).resolves.toBeUndefined();
  });

  it("🛡️ idempotencyKey فاضي ⇒ يرفض داخليًا بلا رمي (نفس عقد usage-accounting)", async () => {
    await expect(
      recordShadowUsage({
        ctx: { userId: "u1", idempotencyKey: "  " },
        feature: "stt",
        unit: "audio_seconds",
        units: 60,
        provider: "assemblyai",
        model: "assemblyai",
      }),
    ).resolves.toBeUndefined();
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("الـmetadata تُعقَّم: أي محتوى حساس يُمرَّر في extraMetadata يُحذف", async () => {
    await recordShadowUsage({
      ctx: CTX,
      feature: "stt",
      unit: "audio_seconds",
      units: 60,
      provider: "assemblyai",
      model: "assemblyai",
      extraMetadata: {
        transcript: "نص محاضرة حساس لا يجوز تخزينه",
        lecture_text: "محتوى",
        stt_error: "PROVIDER_ERROR",
      },
    });
    const meta = lastRow().metadata as Record<string, unknown>;
    expect(meta.transcript).toBeUndefined();
    expect(meta.lecture_text).toBeUndefined();
    // الحقل غير الحساس يبقى
    expect(meta.stt_error).toBe("PROVIDER_ERROR");
  });

  it("units الكسرية تُقرَّب لأسفل في العمود وتبقى دقيقة في metadata", async () => {
    await recordShadowUsage({
      ctx: CTX,
      feature: "stt",
      unit: "audio_seconds",
      units: 90.7,
      provider: "assemblyai",
      model: "assemblyai",
    });
    const row = lastRow();
    expect(row.units).toBe(90);
    const meta = row.metadata as Record<string, unknown>;
    expect(meta.units_exact).toBe(90.7);
  });
});
