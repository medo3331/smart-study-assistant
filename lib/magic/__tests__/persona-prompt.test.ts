import { describe, it, expect } from "vitest";
import { buildMagicSystemPrompt } from "@/lib/magic/persona-prompt";

describe("buildMagicSystemPrompt — هوية Magic Agent", () => {
  it("يتحدث باللهجة المصرية (هوية Magic Agent)", () => {
    const p = buildMagicSystemPrompt({});
    expect(p).toContain("Magic Agent (ماجيك)");
    expect(p).toContain("اللهجة المصرية");
    expect(p).toContain("ماجيك");
  });

  it("يحفظ المصطلحات الإنجليزية (English technical terms)", () => {
    const p = buildMagicSystemPrompt({ subject: "Math" });
    expect(p).toContain("English");
    expect(p).toContain("المادة الحالية: Math");
  });

  it("يحقن subject/lesson/mode في السياق", () => {
    const p = buildMagicSystemPrompt({ subject: "فيزياء", lesson: "الحركة", mode: "explain" });
    expect(p).toContain("المادة الحالية: فيزياء");
    expect(p).toContain("الدرس الحالي: الحركة");
    expect(p).toContain("وضع المحادثة: explain");
  });

  it("يكيّف الشرح حسب المرحلة (stage note)", () => {
    expect(buildMagicSystemPrompt({ stage: "primary" })).toContain("بسط المفاهيم");
    expect(buildMagicSystemPrompt({ stage: "university" })).toContain("أكاديمي");
    expect(buildMagicSystemPrompt({})).toContain("وازن بين البساطة");
  });

  it("قدرات الـ Agent: عقل يفهم الأمر + برمجة + قرار + بحث إنترنت", () => {
    const p = buildMagicSystemPrompt({});
    expect(p).toContain("العقل وفهم الأمر");
    expect(p).toContain("البرمجة والتقنية");
    expect(p).toContain("اتخاذ القرار");
    expect(p).toContain("البحث في الإنترنت");
    expect(p).toContain("Agent متطور");
  });

  it("الأوامر الجاهزة اللي بتستقبلها — كل الأوامر الأساسية موجودة", () => {
    const p = buildMagicSystemPrompt({});
    expect(p).toContain("الأوامر الجاهزة اللي بتستقبلها");
    expect(p).toContain("اختبرني");
    expect(p).toContain("خطط لي");
    expect(p).toContain("مهامي");
    expect(p).toContain("خلّصت");
    expect(p).toContain("تقرير الأسبوع");
  });

  it("لا يحتوي على Markdown formatting tokens كنص", () => {
    const p = buildMagicSystemPrompt({ subject: "x" });
    expect(p).not.toMatch(/\*\*|\#\#|```/);
  });

  it("ممنوعات (safety) موجودة", () => {
    const p = buildMagicSystemPrompt({});
    expect(p).toContain("ممنوعات");
    expect(p).toContain("لا تخترع معلومات");
  });
});
