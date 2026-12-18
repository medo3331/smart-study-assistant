import { describe, expect, it } from "vitest";

import { chatCreditCostForModel } from "../chat-model-pricing";

/**
 * سُلّم تسعير الشات الموافق عليه (1/2/4) — النماذج من lib/ai/models.ts.
 * أي معرّف غير مسجّل = 1 (لا نعاقب على نموذج جديد بلا سعر).
 */
describe("chatCreditCostForModel — سُلّم 1/2/4", () => {
  it("النماذج المجانية والصغيرة = 1", () => {
    expect(chatCreditCostForModel("openai/gpt-oss-20b")).toBe(1);
    expect(chatCreditCostForModel("qwen/qwen3.8-27b")).toBe(1);
    expect(chatCreditCostForModel("nvidia/nemotron-3.5-lightning-30b-a3b")).toBe(1);
    expect(chatCreditCostForModel("llama-3.2-11b-vision-preview")).toBe(1);
    expect(chatCreditCostForModel("nvidia/nemotron-3.5-lightning:free")).toBe(1);
    expect(chatCreditCostForModel("qwen/qwen-2.5-vl-7b-instruct:free")).toBe(1);
  });

  it("النماذج المتوسطة = 2", () => {
    expect(chatCreditCostForModel("openai/gpt-oss-120b")).toBe(2);
    expect(chatCreditCostForModel("nvidia/nemotron-3-super-120b-a12b")).toBe(2);
    expect(chatCreditCostForModel("deepseek-ai/deepseek-v4-flash-0731")).toBe(2);
    expect(chatCreditCostForModel("gemini-3.1-flash-lite")).toBe(2);
    expect(chatCreditCostForModel("gemini-3-flash-preview")).toBe(2);
  });

  it("flagship = 4", () => {
    expect(chatCreditCostForModel("nvidia/nemotron-3-ultra-550b-a55b")).toBe(4);
  });

  it("غير المسجّل/الفاضي = 1 (افتراضي آمن)", () => {
    expect(chatCreditCostForModel("some/brand-new-model")).toBe(1);
    expect(chatCreditCostForModel(null)).toBe(1);
    expect(chatCreditCostForModel(undefined)).toBe(1);
    expect(chatCreditCostForModel("")).toBe(1);
  });

  it("غير حسّاس لحالة الأحرف", () => {
    expect(chatCreditCostForModel("OpenAI/GPT-OSS-120B")).toBe(2);
    expect(chatCreditCostForModel("NVIDIA/NEMOTRON-3-ULTRA-550B-A55B")).toBe(4);
  });
});
