import { describe, expect, it } from "vitest";
import {
  SOURCE_MODES,
  SOURCE_MODE_LABELS,
  isSourceMode,
  sourceModeLine,
  sourceModeStorageKey,
} from "../source-mode";

describe("sourceModeLine — أوضاع المصدر الثلاثة", () => {
  it("من محاضرتي: أولوية المصدر + مرجع الشريحة + تنبيه المعلومات الخارجية + ممنوع الاختلاق", () => {
    const line = sourceModeLine("material");
    expect(line).toContain("من محاضرتي");
    expect(line).toContain("الشريحة/الصفحة");
    expect(line).toContain("معلومة إضافية من خارج محاضرتك");
    expect(line).toContain("ممنوع تمامًا اختلاق");
  });

  it("مصادر خارجية: تصريح واضح إن الإجابة مش من المحاضرة", () => {
    const line = sourceModeLine("external");
    expect(line).toContain("مصادر خارجية");
    expect(line).toContain("مش من محاضرته");
  });

  it("اربط الاثنين: الأولوية للمحاضرة + توسيم الخارجي", () => {
    const line = sourceModeLine("both");
    expect(line).toContain("الأولوية لمحاضرة الطالب");
    expect(line).toContain("خارج محاضرتك");
  });

  it("قيمة تالفة/فاضية ⇒ null بصدق", () => {
    expect(sourceModeLine("random" as never)).toBeNull();
    expect(sourceModeLine(null)).toBeNull();
    expect(sourceModeLine(undefined)).toBeNull();
    expect(isSourceMode("material")).toBe(true);
    expect(isSourceMode("nope")).toBe(false);
  });

  it("الأوضاع والوسوم متسقة (كل وضع له زر بوسم)", () => {
    expect(SOURCE_MODES.length).toBe(3);
    for (const mode of SOURCE_MODES) {
      expect(SOURCE_MODE_LABELS[mode].trim()).toBeTruthy();
    }
  });

  it("مفتاح localStorage لكل درس", () => {
    expect(sourceModeStorageKey("day-1")).toBe("lesson-source-mode:day-1");
  });
});
