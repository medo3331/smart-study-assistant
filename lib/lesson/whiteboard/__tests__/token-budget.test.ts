import { describe, it, expect } from "vitest";
import { estimateMessagesTokens } from "../generate";

// ---------------------------------------------------------------------------
// 💰 ميزانية التوكنز — تقدير البرومبت عشان سقف الرد يمّ تحت 8k TPM لـ Groq
// ---------------------------------------------------------------------------

describe("estimateMessagesTokens", () => {
  it("نص فاضي = صفر", () => {
    expect(estimateMessagesTokens([{ content: "" }])).toBe(0);
  });

  it("التقدير خطي في طول النص — عربي ≈ 2.8 حرف/توكن", () => {
    const one = estimateMessagesTokens([{ content: "ا".repeat(2_800) }]);
    expect(one).toBeGreaterThanOrEqual(1_000);
    expect(one).toBeLessThanOrEqual(1_001);
    const two = estimateMessagesTokens([
      { content: "ا".repeat(2_800) },
      { content: "ب".repeat(2_800) },
    ]);
    // خطي: ضعف النص ⇒ ضعف التقدير (مع سقف تقريب ±1).
    expect(two).toBeGreaterThanOrEqual(one * 2 - 1);
    expect(two).toBeLessThanOrEqual(one * 2 + 1);
  });

  it("برومبت واقعي للسبورة بيقدّر تحت ميزانية Groq المجانية", () => {
    // برومبت تقريبي: تعليمات + سلايدات 4000 حرف + سياق 1200 حرف.
    const prompt = [
      { content: "تعليمات. ".repeat(300) }, // ~3.6k حرف
      { content: "س".repeat(4_000) },
      { content: "ك".repeat(1_200) },
    ];
    const est = estimateMessagesTokens(prompt);
    // لازم يسيب 2.5k+ توكنز للرد جوه ميزانية 7500.
    expect(7500 - est).toBeGreaterThanOrEqual(2_500);
  });
});
