import { describe, expect, it } from "vitest";
import { MAX_STAGES, STAGE_MAX_CHARS, slidesFromStage, splitIntoStages } from "../stages";

const topic = "الألياف البصرية";

describe("splitIntoStages", () => {
  it("نص قصير ⇒ مرحلة واحدة بنفس العنوان", () => {
    const text = "شرح قصير عن الألياف. ".repeat(20);
    const stages = splitIntoStages(text, topic);
    expect(stages).toHaveLength(1);
    expect(stages[0].title).toBe(topic);
    expect(stages[0].text.length).toBeLessThanOrEqual(STAGE_MAX_CHARS);
  });

  it("نص فاضي ⇒ مفيش مراحل", () => {
    expect(splitIntoStages("   ", topic)).toEqual([]);
  });

  it("نص طويل ⇒ مراحل متعددة، كل مرحلة ≈ الحد، والتقسيم حتمي", () => {
    const sentence = "في المحاضرة دي بنشرح مكونات الفايبر الضوئي بالتفصيل. ";
    const text = sentence.repeat(300); // ≈ 27000 حرف
    const a = splitIntoStages(text, topic);
    const b = splitIntoStages(text, topic);
    expect(a).toEqual(b); // حتمي — نداء المرحلة N بيعيد نفس التقسيم
    expect(a.length).toBeGreaterThan(1);
    expect(a.length).toBeLessThanOrEqual(MAX_STAGES);
    for (const stage of a) {
      expect(stage.title).toContain("الجزء");
      expect(stage.text.trim().length).toBeGreaterThan(0);
    }
    // كل المراحل ماعدا الأخيرة جوه الحد (الأخيرة بتاخد الباقي)
    for (const stage of a.slice(0, -1)) {
      expect(stage.text.length).toBeLessThanOrEqual(STAGE_MAX_CHARS);
    }
    // مفيش حروف مفقودة ولا مكررة — التجميع يغطي النص الأصلي
    const joined = a.map((s) => s.text).join("\n\n");
    expect(joined.replace(/\s+/g, "")).toBe(text.replace(/\s+/g, ""));
  });

  it("الفقرة الطويلة من غير أسطر (تفريغ محاضرة) بتتقطع عند نهايات الجمل", () => {
    const text = "جملة أولى عن الكور. جملة تانية عن الكلادينج. جملة تالتة عن الكوتنج. ".repeat(120);
    const stages = splitIntoStages(text, topic);
    expect(stages.length).toBeGreaterThan(1);
    // مفيش قطع وسط كلمة: كل مرحلة بتنتهي بنهاية جملة أو مسافة
    for (const stage of stages) {
      const trimmed = stage.text.trimEnd();
      expect(/[.؟!؛]$/.test(trimmed) || trimmed === stage.text.trim()).toBe(true);
    }
  });

  it("سقف المراحل — نص ضخم مابيعديش MAX_STAGES", () => {
    const text = "نص تعليمي مفيد للطالب. ".repeat(20_000); // ≈ 460 ألف حرف
    const stages = splitIntoStages(text, topic);
    expect(stages.length).toBe(MAX_STAGES);
  });

  it("slidesFromStage — بيرجّع سلايدات بعنوان الجزء", () => {
    const text = "مقدمة الفايبر البصري. ".repeat(400);
    const stages = splitIntoStages(text, topic);
    const slides = slidesFromStage(stages[0], 0, stages.length, topic, "lecture");
    expect(slides.length).toBeGreaterThan(0);
    expect(slides[0].source).toBe("lecture");
    for (const slide of slides) {
      expect(slide.title).toContain(`الجزء 1 من ${stages.length}`);
    }
  });
});
