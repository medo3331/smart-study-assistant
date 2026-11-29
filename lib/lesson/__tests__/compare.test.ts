import { describe, expect, it } from "vitest";
import {
  buildComparePrompt,
  comparePairKey,
  parseComparison,
  validateCompareInput,
} from "../compare";

describe("comparePairKey", () => {
  it("ثابت لأي ترتيب إدخال وبعد التطبيع العربي", () => {
    expect(comparePairKey("الضغط الجوي", "الضغط  الجوي")).toBe(comparePairKey("الضغط الجوي", "الضغط الجوي"));
    expect(comparePairKey("قانون أ", "قانون ب")).toBe(comparePairKey("قانون ب", "قانون أ"));
  });
});

describe("validateCompareInput", () => {
  it("يرفض مفهومين متطابقين بعد التطبيع", () => {
    expect(validateCompareInput("الضغط", "الضغط").ok).toBe(false);
    expect(validateCompareInput("اسئلة", "أسئلة").ok).toBe(false);
  });

  it("يرفض فاضي/قصير", () => {
    expect(validateCompareInput("", "شئ").ok).toBe(false);
    expect(validateCompareInput("ا", "شئتاني").ok).toBe(false);
  });

  it("يقبل زوج مختلف — والتطبيع بيقط الحواف", () => {
    const result = validateCompareInput("  الضغط الجوي  ", "الرياح");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.a).toBe("الضغط الجوي");
      expect(result.b).toBe("الرياح");
    }
  });
});

describe("parseComparison", () => {
  it("يقبل مقارنة بجدول ماركداون", () => {
    const table = "**أوجه التشابه**\nالاتنين قوانين فيزيائية\n\n| وجه | أ | ب |\n|---|---|---|\n| الوحدة | N | kg |";
    expect(parseComparison(table)).toBe(table);
  });

  it("يقبل مقارنة بعناوين بدون جدول", () => {
    const text = "**أوجه التشابه**: كتير\n**أوجه الاختلاف**: واضحة ومفصلة زي ما الطالب محتاج يفرق بينهم صح";
    expect(parseComparison(text)).toBe(text);
  });

  it("يرفض رد قصير/غير منظم", () => {
    expect(parseComparison("قريبين من بعض")).toBeNull();
    expect(parseComparison("")).toBeNull();
  });

  it("بيقطّع الطول الأقصى", () => {
    const long = "| وجه | أ | ب |\n" + "x".repeat(10_000);
    const parsed = parseComparison(long);
    expect(parsed).not.toBeNull();
    expect(parsed!.length).toBeLessThanOrEqual(6000);
  });
});

describe("buildComparePrompt", () => {
  it("فيه المفهومين والدرس والمادة وأقسام المقارنة المطلوبة", () => {
    const prompt = buildComparePrompt("ديناميكا", "فيزياء", "سرعة", "تسارع");
    expect(prompt).toContain("سرعة");
    expect(prompt).toContain("تسارع");
    expect(prompt).toContain("ديناميكا");
    expect(prompt).toContain("فيزياء");
    expect(prompt).toContain("أوجه التشابه");
    expect(prompt).toContain("متى تستخدم");
  });
});
