import { describe, expect, it } from "vitest";

import {
  formatOrderReference,
  isValidOrderReference,
  normalizeOrderReference,
  orderReferenceSearchTerm,
  ORDER_REFERENCE_ALPHABET,
  ORDER_REFERENCE_LENGTH,
} from "@/lib/store/order-reference";
import { generateOrderReference } from "@/lib/store/order-reference-server";

/**
 * مرجع الطلب (MG-XXXX) — الصيغة والتحقق والتوليد.
 * السبب: المرجع بيتكتب في ملاحظة التحويل وبيتطابَق يدويًا، فأي حرف ملتبس
 * أو صيغة مختلفة بين العرض والتحقق = تحويل مش بيتطابق.
 */
describe("مرجع الطلب — الصيغة", () => {
  it("الأبجدية مستبعدة 0 1 I O (أحرف بتتقرا غلط في التليفون)", () => {
    expect(ORDER_REFERENCE_ALPHABET).not.toMatch(/[01IO]/);
    expect(ORDER_REFERENCE_LENGTH).toBe(4);
  });

  it("formatOrderReference بيبني MG-XXXX ويوحّد الحروف لكبيرة", () => {
    expect(formatOrderReference("7k4p")).toBe("MG-7K4P");
  });

  it("isValidOrderReference بيقبل الصيغة الصحيحة بس", () => {
    expect(isValidOrderReference("MG-7K4P")).toBe(true);
    expect(isValidOrderReference(" mg-7k4p ")).toBe(true);
    expect(isValidOrderReference("MG-7K4")).toBe(false);
    expect(isValidOrderReference("MG-0K4P")).toBe(false); // 0 مستبعدة
    expect(isValidOrderReference("XX-7K4P")).toBe(false);
    expect(isValidOrderReference("")).toBe(false);
    expect(isValidOrderReference(null)).toBe(false);
    expect(isValidOrderReference(42)).toBe(false);
  });

  it("normalizeOrderReference بيرجّع الصيغة المطبَّعة أو null", () => {
    expect(normalizeOrderReference("mg-7k4p")).toBe("MG-7K4P");
    expect(normalizeOrderReference("7K4P")).toBeNull();
    expect(normalizeOrderReference(undefined)).toBeNull();
  });

  it("orderReferenceSearchTerm بيقبل المرجع كامل أو الحروف بس (بحث الأدمن)", () => {
    expect(orderReferenceSearchTerm("MG-7K4P")).toBe("MG-7K4P");
    expect(orderReferenceSearchTerm("7k4p")).toBe("MG-7K4P");
    expect(orderReferenceSearchTerm("mg7k4p")).toBe("MG-7K4P");
    expect(orderReferenceSearchTerm("7k4")).toBeNull();
    expect(orderReferenceSearchTerm("")).toBeNull();
    expect(orderReferenceSearchTerm(null)).toBeNull();
  });
});

describe("مرجع الطلب — التوليد", () => {
  it("بيولّد صيغة صحيحة دايمًا", () => {
    for (let i = 0; i < 200; i += 1) {
      const reference = generateOrderReference();
      expect(isValidOrderReference(reference)).toBe(true);
      expect(reference).toHaveLength(7); // MG- + 4
    }
  });

  it("بيستخدم الأبجدية كلها لما الاختيار محقون (اختبار حتمي)", () => {
    let cursor = 0;
    const pick = () => {
      const value = cursor;
      cursor = (cursor + 1) % ORDER_REFERENCE_ALPHABET.length;
      return value;
    };
    const reference = generateOrderReference(pick);
    expect(reference).toBe(
      `MG-${ORDER_REFERENCE_ALPHABET[0]}${ORDER_REFERENCE_ALPHABET[1]}${ORDER_REFERENCE_ALPHABET[2]}${ORDER_REFERENCE_ALPHABET[3]}`,
    );
  });

  it("pick خارج المدى ما يطلّعش undefined في المرجع", () => {
    const reference = generateOrderReference(() => 999);
    expect(reference).not.toContain("undefined");
    expect(isValidOrderReference(reference)).toBe(true);
  });

  it("100 مرجع مش كلهم نفس القيمة (عشوائية حقيقية)", () => {
    const set = new Set(Array.from({ length: 100 }, () => generateOrderReference()));
    expect(set.size).toBeGreaterThan(50);
  });
});
