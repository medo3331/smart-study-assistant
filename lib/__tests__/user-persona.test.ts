/* B4.0.2g-f: مفيش ديفولت صامت لـ "برمجة" — السياق التعليمي يقدّم نفسه أو ما فيش. */
import { describe, expect, it } from "vitest";
import { buildPersonaContext, DEFAULT_FIELD, isField, resolveSavedPrimarySubject } from "../user-persona";

describe("DEFAULT_FIELD policy (B4.0.2g-f)", () => {
  it("has no silent 'programming' default", () => {
    expect(DEFAULT_FIELD).toBeNull();
    // الـ UI default بتاع الاقتراحات بيتعامل مع null عادي (getField fallback).
    expect(isField("programming")).toBe(true);
  });

  it("buildPersonaContext omits the field line when field is null", () => {
    const context = buildPersonaContext("student", "high", null);
    expect(context).not.toContain("البرمجة");
    expect(context.length).toBeGreaterThan(0); // سطر الشخصية/المستوى موجود
  });

  it("buildPersonaContext keeps the field line only when explicitly chosen", () => {
    const context = buildPersonaContext("student", "high", "programming");
    expect(context).toContain("البرمجة");
  });
});

describe("resolveSavedPrimarySubject", () => {
  it("يستخدم المادة الأساسية المحفوظة أولًا", () => {
    expect(resolveSavedPrimarySubject("فيزياء", ["رياضيات", "فيزياء"])).toBe("فيزياء");
  });

  it("يستخدم أول مادة محفوظة عند غياب المادة الأساسية", () => {
    expect(resolveSavedPrimarySubject(null, ["رياضيات", "فيزياء"])).toBe("رياضيات");
  });

  it("يرجع نص فاضي لو مفيش بيانات صالحة", () => {
    expect(resolveSavedPrimarySubject(null, [])).toBe("");
    expect(resolveSavedPrimarySubject(null, null)).toBe("");
  });
});
