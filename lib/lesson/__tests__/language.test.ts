import { describe, expect, it } from "vitest";
import {
  detectContentLanguage,
  isContentLanguage,
  isExplanationLanguageChoice,
  explanationLanguageInstruction,
  resolveExplanationLanguage,
  tutorLanguageLine,
  MIN_LANGUAGE_SAMPLE_LETTERS,
  type ContentLanguage,
} from "../language";

describe("detectContentLanguage", () => {
  it("بيكتشف النص العربي", () => {
    const text = "التحكم في الأنظمة الخطية هو فرع من هندسة التحكم يهتم بدراسة سلوك الأنظمة الديناميكية واستقرارها تحت تأثير الإشارات الخارجية المختلفة.";
    expect(detectContentLanguage(text)).toBe("ar");
  });

  it("بيكتشف النص الإنجليزي", () => {
    const text =
      "Linear control systems focus on the behavior of dynamic systems under external input signals. Stability analysis is a core concept in control engineering and feedback design.";
    expect(detectContentLanguage(text)).toBe("en");
  });

  it("الإنجليزي مع مصطلحات تقنية قليلة بالعربي بيفضل إنجليزي", () => {
    const text =
      "A feedback loop compares the output with the desired reference. In this lecture we derive the transfer function of a DC motor and study its poles. المصطلحات دي شائعة.";
    expect(detectContentLanguage(text)).toBe("en");
  });

  it("نص قصير جدًا ⇒ null بصدق (مفيش إشارة كافية)", () => {
    expect(detectContentLanguage("Hello")).toBeNull();
    expect(detectContentLanguage("مرحبا")).toBeNull();
    expect(detectContentLanguage("")).toBeNull();
    expect(detectContentLanguage(null)).toBeNull();
    expect(detectContentLanguage(undefined)).toBeNull();
  });

  it("أرقام ورموز بدون حروف لغوية ⇒ null", () => {
    expect(detectContentLanguage("1234567890 +-*/ = 42")).toBeNull();
  });

  it("العتبة: أقل حروف من الحد الأدنى مش بيكتشف", () => {
    const short = "a".repeat(MIN_LANGUAGE_SAMPLE_LETTERS - 1);
    expect(detectContentLanguage(short)).toBeNull();
    const enough = "a".repeat(MIN_LANGUAGE_SAMPLE_LETTERS);
    expect(detectContentLanguage(enough)).toBe("en");
  });
});

describe("resolveExplanationLanguage", () => {
  it("الاختيار الصريح بيتفوق على الكشف", () => {
    expect(resolveExplanationLanguage("ar", "en")).toBe("ar");
    expect(resolveExplanationLanguage("en", "ar")).toBe("en");
  });

  it("auto ⇒ لغة المادة المكتشفة", () => {
    expect(resolveExplanationLanguage("auto", "en")).toBe("en");
    expect(resolveExplanationLanguage("auto", "ar")).toBe("ar");
  });

  it("auto ومفيش كشف ⇒ عربي (لغة المنتج الافتراضية)", () => {
    expect(resolveExplanationLanguage("auto", null)).toBe("ar");
    expect(resolveExplanationLanguage(null, null)).toBe("ar");
  });
});

describe("عقود البرومبتات", () => {
  it("تعليمة الإنجليزي بتطلب إنجليزي كامل وتمنع العربي", () => {
    const line = explanationLanguageInstruction("en");
    expect(line).toMatch(/English/i);
    expect(line).toMatch(/Do NOT/);
  });

  it("تعليمة العربي بتطلب عربي مع مصطلحات إنجليزية", () => {
    const line = explanationLanguageInstruction("ar");
    expect(line).toMatch(/العربية/);
    expect(line).toMatch(/الإنجليزية/);
  });

  it("سطر سياق الـ Tutor بيوافق اللغة المفعّلة", () => {
    expect(tutorLanguageLine("en" as ContentLanguage)).toMatch(/English/);
    expect(tutorLanguageLine("ar" as ContentLanguage)).toMatch(/العربية/);
  });
});

describe("المدققين", () => {
  it("isContentLanguage / isExplanationLanguageChoice بيقبولوا الصالح بس", () => {
    expect(isContentLanguage("ar")).toBe(true);
    expect(isContentLanguage("en")).toBe(true);
    expect(isContentLanguage("fr")).toBe(false);
    expect(isContentLanguage(null)).toBe(false);
    expect(isExplanationLanguageChoice("auto")).toBe(true);
    expect(isExplanationLanguageChoice("same")).toBe(false);
  });
});
