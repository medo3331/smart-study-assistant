import { describe, expect, it } from "vitest";
import { buildWhiteboardImagePrompt } from "../ai-image";

describe("buildWhiteboardImagePrompt", () => {
  it("برومبت إنجليزي فيه موضوع الدرس وتعليمات عدم النص", () => {
    const prompt = buildWhiteboardImagePrompt({ topic: "دورة الدم" });
    expect(prompt).toContain("دورة الدم");
    expect(prompt).toContain("Educational diagram");
    expect(prompt).toContain("Do not include any written text");
  });

  it("عنوان الفصل والمادة بيدخلوا البرومبت لو موجودين", () => {
    const prompt = buildWhiteboardImagePrompt({
      topic: "دورة الدم",
      chapterTitle: "القلب",
      subject: "أحياء",
    });
    expect(prompt).toContain("القلب");
    expect(prompt).toContain("Subject area: أحياء");
    expect(prompt).toContain("Specifically focusing on: القلب");
  });

  it("من غير فصل أو مادة — البرومبت بيشتغل عادي", () => {
    const prompt = buildWhiteboardImagePrompt({ topic: "التمثيل الضوئي" });
    expect(prompt).toContain("التمثيل الضوئي");
    expect(prompt).not.toContain("Subject area:");
    expect(prompt).not.toContain("Specifically focusing on:");
  });

  it("بيتقص الموضوع الطويل لـ200 حرف", () => {
    const longTopic = "أ".repeat(300);
    const prompt = buildWhiteboardImagePrompt({ topic: longTopic });
    // 200 حرف من الموضوع + النص الثابت حوليه (~370 حرف ثابت)
    expect(prompt.length).toBeLessThan(600);
    // التقص فعليًا شغال — مش 300 حرف من الموضوع
    expect(prompt).not.toContain("أ".repeat(250));
  });

  it("بيتقص عنوان الفصل لـ120 حرف والمادة لـ120 حرف", () => {
    const prompt = buildWhiteboardImagePrompt({
      topic: "موضوع",
      chapterTitle: "ب".repeat(200),
      subject: "ج".repeat(200),
    });
    // التقص بيمنع البرومبت من التضخم — سقف ~700 حرف
    expect(prompt.length).toBeLessThan(700);
    expect(prompt).not.toContain("ب".repeat(150));
    expect(prompt).not.toContain("ج".repeat(150));
  });

  it("مسافات زايدة around_topic بتتقص", () => {
    const prompt = buildWhiteboardImagePrompt({ topic: "  دورة الدم  " });
    expect(prompt).toContain('"دورة الدم"');
    expect(prompt).not.toContain('"  دورة الدم  "');
  });

  it("تعليمات ممنوع النصوص موجودة Always — مش اختيارية", () => {
    const prompt = buildWhiteboardImagePrompt({ topic: "أي موضوع" });
    expect(prompt).toContain("Do not include any written text");
    expect(prompt).toContain("no typography");
  });
});
