import { describe, it, expect } from "vitest";
import {
  settleUnifiedAiUsage,
  validateSettlement,
  type UsageAttempt,
} from "../unified-ai-billing";
import {
  PROVIDER_COST_RATES,
  CREDIT_CONVERSION,
} from "../pricing-config";
import type { UsageRequestContext } from "../usage-context";

/**
 * 💰 توصيل التسوية الفعلية (Phase 4) — سياسة الراوت الحسابية.
 *
 * الراوت بعد نجاح unifiedAI:
 *   1. يبني UsageAttempt[] من result.usageReport (الأساسية + fallback).
 *   2. يستدعي settleUnifiedAiUsage ⇒ credits (استهلاك فعلي بالكريدت).
 *   3. finalAmount = clamp(ceil(credits), 1, reserved) — التسوية تقلّل فقط.
 *   4. settle_ai_credit(p_ref_id, p_final_amount) ⇒ استرداد الفرق (idempotent).
 *
 * ⚠️ حالة الإنتاج الحالية: PROVIDER_COST_RATES و CREDIT_CONVERSION فارغة
 *   (null) — عقد الوحدة: صاحب العمل يوافق على الأرقام أولًا. لذلك كل
 *   العمليات بترجع pending_reconcile ⇒ الحجز يفضل زي ما هو (سلوك اليوم).
 */

const ctx: UsageRequestContext = {
  operationId: "op-settlement-wiring",
  idempotencyKey: "idem-settlement-wiring",
  source: "server",
};

const attempt = (over: Partial<UsageAttempt>): UsageAttempt => ({
  attemptId: "a1",
  operationId: ctx.operationId,
  attemptStatus: "initial",
  provider: "groq",
  model: "openai/gpt-oss-120b",
  eventStatus: "completed",
  inputTokens: null,
  outputTokens: null,
  cachedTokens: null,
  estimated: false,
  latencyMs: null,
  error: null,
  ...over,
});

describe("AI credit settlement wiring (Phase 4)", () => {
  it("unconfigured rates (production today) ⇒ pending_reconcile ⇒ الحجز يفضل زي ما هو", async () => {
    // تأكيد عقد الوحدة: مفيش أسعار موثقة الآن
    expect(PROVIDER_COST_RATES.groq.input_tokens).toBeNull();
    expect(CREDIT_CONVERSION.conversionFactor).toBeNull();

    const summary = await settleUnifiedAiUsage(
      null, // الأحداث اتسجلت داخل unifiedAI — التسوية حسابية فقط هنا
      ctx,
      [
        attempt({ inputTokens: 5000, outputTokens: 800 }),
      ],
      0,
      ctx.operationId,
      "openai/gpt-oss-120b",
      "user-1",
    );
    expect(summary.finalStatus).toBe("pending_reconcile");
    expect(summary.credits).toBe(0);
    // سياسة الراوت: pending_reconcile ⇒ لا settle_ai_credit ⇒ الخصم الثابت يفضل
  });

  it("configured rates ⇒ settled ⇒ الصيغة: final = clamp(ceil(credits), 1, reserved)", async () => {
    // نضبط قيمًا معتمدة افتراضيًا (اختبار فقط — الوحدة mutable عمدًا)
    const prevRates = PROVIDER_COST_RATES.groq;
    const prevConv = { ...CREDIT_CONVERSION };
    try {
      PROVIDER_COST_RATES.groq.input_tokens = 0.05; // $ لكل 1M توكن إدخال
      PROVIDER_COST_RATES.groq.output_tokens = 0.20;
      CREDIT_CONVERSION.conversionFactor = 0.05; // وحدة عملة لكل كريدت
      CREDIT_CONVERSION.margin = 0.2;
      CREDIT_CONVERSION.minCredit = 0.5;
      CREDIT_CONVERSION.decimals = 2;

      // استخدام صغير: 1k in / 100 out ⇒ cost = (1000/1M)*0.05 + (100/1M)*0.2
      //   = 0.00007 ⇒ customer = *1.2 ⇒ credits = 0.0017 ⇒ < minCredit 0.5 ⇒ 0.5
      const small = await settleUnifiedAiUsage(
        null, ctx,
        [attempt({ inputTokens: 1000, outputTokens: 100 })],
        0, ctx.operationId, "openai/gpt-oss-120b", "user-1",
      );
      expect(small.finalStatus).toBe("settled");
      expect(small.credits).toBeCloseTo(0.5, 5);
      // حجز 1 كريدت ⇒ final = min(1, ceil(0.5)) = 1 ⇒ لا فرق يُسترد
      const finalSmall = Math.min(1, Math.max(1, Math.ceil(small.credits)));
      expect(finalSmall).toBe(1);

      // استخدام متوسط: 100k in / 20k out ⇒ cost = 0.005 + 0.004 = 0.009
      //   ⇒ customer = 0.0108 ⇒ credits = 0.216 ⇒ < 0.5 ⇒ 0.5 ⇒ ceil = 1
      const medium = await settleUnifiedAiUsage(
        null, ctx,
        [attempt({ inputTokens: 100_000, outputTokens: 20_000 })],
        0, ctx.operationId, "openai/gpt-oss-120b", "user-1",
      );
      expect(medium.finalStatus).toBe("settled");
      const finalMedium = Math.min(5, Math.max(1, Math.ceil(medium.credits)));
      // حجز متعدد (رؤية/ملف تقيل = 5) ⇒ الاسترداد = 5 - 1 = 4 كريدت
      expect(5 - finalMedium).toBe(4);

      // التسوية لا تقترح أبدًا أكثر من المحجوز (validateSettlement + clamp في الراوت)
      expect(validateSettlement(medium.credits, 5).ok).toBe(true);
    } finally {
      PROVIDER_COST_RATES.groq = prevRates;
      Object.assign(CREDIT_CONVERSION, prevConv);
    }
  });

  it("fallback نجح بعد فشل الأساسي ⇒ المحاولات كلها تدخل الحساب والمحاولة الناجحة تُسعّر", async () => {
    const prevRates = PROVIDER_COST_RATES.nvidia;
    const prevConv = { ...CREDIT_CONVERSION };
    try {
      PROVIDER_COST_RATES.nvidia.input_tokens = 0.05;
      PROVIDER_COST_RATES.nvidia.output_tokens = 0.20;
      CREDIT_CONVERSION.conversionFactor = 0.05;
      CREDIT_CONVERSION.margin = 0.2;
      CREDIT_CONVERSION.minCredit = 0.5;
      CREDIT_CONVERSION.decimals = 2;

      const summary = await settleUnifiedAiUsage(
        null, ctx,
        [
          attempt({ attemptId: "a1", attemptStatus: "initial", provider: "groq", ok: undefined, eventStatus: "error", error: "429" } as Partial<UsageAttempt>),
          attempt({ attemptId: "a2", attemptStatus: "fallback", provider: "nvidia", model: "nvidia/loom", inputTokens: 200_000, outputTokens: 40_000 }),
        ],
        1, // المحاولة الناجحة = الثانية
        ctx.operationId,
        "nvidia/loom",
        "user-1",
      );
      expect(summary.finalStatus).toBe("settled");
      // تُسعَّر المحاولة الناجحة فقط — تكلفة إجمالية: (200k/1M)*0.05 + (40k/1M)*0.2 = 0.018
      expect(summary.providerCost).toBeCloseTo(0.018, 6);
    } finally {
      PROVIDER_COST_RATES.nvidia = prevRates;
      Object.assign(CREDIT_CONVERSION, prevConv);
    }
  });
});
