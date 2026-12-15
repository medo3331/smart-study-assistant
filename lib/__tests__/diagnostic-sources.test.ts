import { describe, expect, it } from "vitest";
import {
  buildWorkspaceContentText,
  capSourceText,
  DIAGNOSTIC_SOURCE_CAP_CHARS,
  sanitizeGeneratedMcqs,
} from "../ai/diagnostic-ai";

describe("buildWorkspaceContentText — شرح مساحة العمل كمصدر امتحانات", () => {
  it("يجمع الشرح العام والمقتبس وتفاسير الوحدات", () => {
    const text = buildWorkspaceContentText({
      explanation: "شرح عام للمحاضرة",
      cited_explanation: "شرح مقتبس من المصدر",
      unit_explanations: [
        { unit: "وحدة 1", explanation: "شرح الوحدة الأولى" },
        { unit: "وحدة 2", explanation: "شرح الوحدة الثانية" },
      ],
    });
    expect(text).toContain("شرح عام للمحاضرة");
    expect(text).toContain("شرح مقتبس من المصدر");
    expect(text).toContain("شرح الوحدة الأولى");
    expect(text).toContain("شرح الوحدة الثانية");
  });

  it("بيتجاهل الحقول الفاضية والأنواع الغلط — مفيش نصوص وهمية", () => {
    expect(buildWorkspaceContentText({})).toBe("");
    expect(buildWorkspaceContentText({ explanation: "   " })).toBe("");
    expect(
      buildWorkspaceContentText({ unit_explanations: [null, 42, { explanation: 7 }] })
    ).toBe("");
  });

  it("وحدة من غير شرح بتتتجاهل من غير ما تكسر الباقي", () => {
    const text = buildWorkspaceContentText({
      unit_explanations: [{ unit: "وحدة" }, { explanation: "موجود" }],
    });
    expect(text).toBe("موجود");
  });
});

describe("capSourceText — حد السياق لكل محاضرة", () => {
  it("النص القصير بيتعدى زي ما هو", () => {
    expect(capSourceText("  نص قصير  ")).toBe("نص قصير");
  });
  it("النص الطويل بيتقص على الحد — عشان حد TPM للمزوّد", () => {
    const long = "ا".repeat(DIAGNOSTIC_SOURCE_CAP_CHARS + 500);
    expect(capSourceText(long).length).toBe(DIAGNOSTIC_SOURCE_CAP_CHARS);
  });
});

describe("sanitizeGeneratedMcqs — حارس الجودة زي ما هو", () => {
  it("بيرفض سؤال فاضي و dedupe المتكرر", () => {
    const out = sanitizeGeneratedMcqs(
      [
        { question: "؟", options: ["ا", "ب", "ج", "د"], correctAnswer: 0 },
        { question: "سؤال حقيقي عن المادة؟", options: ["ا", "ب", "ج", "د"], correctAnswer: 1, explanation: "" },
        { question: "سؤال حقيقي عن المادة؟", options: ["ا", "ب", "ج", "د"], correctAnswer: 1 },
      ],
      5
    );
    expect(out).toHaveLength(1);
    expect(out[0].question).toContain("سؤال حقيقي");
  });
});
