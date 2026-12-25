import { describe, expect, it } from "vitest";
import { approximateTextWidth, ruledLinesFor, RULED_LINE_GAP, writingUnits } from "../ruled";

describe("ruled.ts — سطور الدفتر", () => {
  it("بيولد خطوط أفقية بمسافة ثابتة بتغطي العرض", () => {
    const lines = ruledLinesFor(1000, 600);
    expect(lines.length).toBeGreaterThan(5);
    for (const l of lines) {
      expect(l.y1).toBe(l.y2);
      expect(l.x1).toBe(0);
      expect(l.x2).toBe(1000);
    }
    // المسافة بين أي خطين متتاليين = RULED_LINE_GAP
    for (let i = 1; i < lines.length; i++) {
      expect(lines[i].y1 - lines[i - 1].y1).toBe(RULED_LINE_GAP);
    }
  });

  it("العرض بيتوسّع مع عدد الفصول (العالم الواسع)", () => {
    const one = ruledLinesFor(1000, 600);
    const three = ruledLinesFor(3000, 600);
    expect(three[0].x2).toBe(3000);
    expect(one[0].x2).toBe(1000);
    expect(three.length).toBe(one.length); // نفس عدد الأسطر، عرض مختلف
  });
});

describe("writingUnits — وحدات الكتابة", () => {
  it("العربي بيتقسم كلمات — حرف بحرف بيقطع التشكيل", () => {
    const units = writingUnits("الليف البصري");
    expect(units.map((u) => u.text)).toEqual(["الليف", "البصري"]);
    expect(units[0].space).toBe(true);
    expect(units[1].space).toBe(false);
  });

  it("اللاتيني بيتقسم حرف بحرف", () => {
    const units = writingUnits("CPU");
    expect(units.map((u) => u.text)).toEqual(["C", "P", "U"]);
    expect(units.every((u) => !u.space)).toBe(true);
  });

  it("النص المختلط الغالب عليه عربي ⇒ كلمات", () => {
    const units = writingUnits("الـ CPU بيشرحArchitecture");
    // غالبية أحرف عربية ⇒ كلمات
    expect(units.length).toBeLessThan("الـ CPU بيشرحArchitecture".length);
  });

  it("النص الفاضي ⇒ وحدات فاضية بلا كراش", () => {
    expect(writingUnits("")).toEqual([]);
  });
});

describe("approximateTextWidth", () => {
  it("بيزيد مع طول النص وحجم الخط وبيتقيد بسقف", () => {
    expect(approximateTextWidth("abc", 20)).toBeLessThan(approximateTextWidth("abcdef", 20));
    expect(approximateTextWidth("abcdef", 20)).toBeLessThan(approximateTextWidth("abcdef", 40));
    expect(approximateTextWidth("x".repeat(500), 60)).toBeLessThanOrEqual(980);
  });
});
