import { describe, expect, it } from "vitest";
import {
  TEACHING_METHODS,
  methodsForProfile,
  isMethodSuitable,
  QUIZ_ME_TUTOR_LINE,
} from "../teaching-methods";

describe("TEACHING_METHODS — طرق الشرح التفاعلية", () => {
  it("كل طريقة لها وسم ووصف و suitableFor صالح", () => {
    expect(TEACHING_METHODS.length).toBeGreaterThanOrEqual(6);
    for (const method of TEACHING_METHODS) {
      expect(method.label.trim()).toBeTruthy();
      expect(method.hint.trim()).toBeTruthy();
      expect(method.suitableFor === "all" || method.suitableFor.length > 0).toBe(true);
    }
  });

  it("معرّفات الطرق الجديدة الخمسة موجودة", () => {
    const ids = TEACHING_METHODS.map((m) => m.id);
    for (const id of ["matching", "guided-lab", "quiz-me", "weak-quiz", "draw-explain"] as const) {
      expect(ids).toContain(id);
    }
  });
});

describe("methodsForProfile — الظهور الذكي حسب البروفايل", () => {
  it("«حل معايا» يظهر في math/engineering/cs بس", () => {
    for (const profile of ["math", "engineering", "cs"] as const) {
      expect(isMethodSuitable("guided-lab", profile)).toBe(true);
    }
    for (const profile of ["medical", "humanities", "general"] as const) {
      expect(isMethodSuitable("guided-lab", profile)).toBe(false);
      expect(methodsForProfile(profile).some((m) => m.id === "guided-lab")).toBe(false);
    }
  });

  it("«خريطة/رسم» يظهر في humanities/medical (والطرق العامة للجميع)", () => {
    expect(isMethodSuitable("draw-explain", "humanities")).toBe(true);
    expect(isMethodSuitable("draw-explain", "medical")).toBe(true);
    expect(isMethodSuitable("draw-explain", "math")).toBe(false);
    // خريطة المفاهيم نفسها عامة — «اشرح بالرسم» هي المخصوصة.
    expect(isMethodSuitable("mindmap", "math")).toBe(true);
  });

  it("طرق all ظاهرة لكل البروفايلات — والقائمة مش فاضية أبدًا", () => {
    for (const profile of ["medical", "engineering", "math", "cs", "humanities", "general"] as const) {
      const methods = methodsForProfile(profile);
      expect(methods.length).toBeGreaterThan(0);
      expect(methods.some((m) => m.id === "matching")).toBe(true);
      expect(methods.some((m) => m.id === "quiz-me")).toBe(true);
    }
  });

  it("طريقة غير موجودة ⇒ غير مناسبة (بصدق)", () => {
    expect(isMethodSuitable("not-a-method" as never, "math")).toBe(false);
  });
});

describe("QUIZ_ME_TUTOR_LINE — وضع المدرّس", () => {
  it("تعليمات صريحة: سؤال واحد بالرد + تصحيح بعد الإجابة + ممنوع الحل دفعة واحدة", () => {
    expect(QUIZ_ME_TUTOR_LINE).toContain("سؤال واحد بس في كل رد");
    expect(QUIZ_ME_TUTOR_LINE).toContain("استنى إجابته");
    expect(QUIZ_ME_TUTOR_LINE).toContain("صحّح إجابته");
    expect(QUIZ_ME_TUTOR_LINE).toContain("ممنوع تحل له");
  });
});
