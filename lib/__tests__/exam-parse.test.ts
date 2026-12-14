import { describe, it, expect } from "vitest";
import { parseExamFields, missingExamFields } from "@/lib/exam-parse";

describe("parseExamFields", () => {
  it("ناتج سليم — كل الحقول تُقبل", () => {
    const p = parseExamFields({
      subject: "تحليل",
      examDate: "2026-02-15",
      targetGrade: "85%",
      topics: "نهايات، اشتقاق",
      lectureCount: 12,
    });
    expect(p).toEqual({
      subject: "تحليل",
      examDate: "2026-02-15",
      targetGrade: "85%",
      topics: "نهايات، اشتقاق",
      lectureCount: 12,
    });
    expect(missingExamFields(p)).toEqual([]);
  });

  it("ممنوع التخمين — حقول ناقصة تُرجع null مش قيم مختلقة", () => {
    const p = parseExamFields({ subject: "فيزياء" });
    expect(p.subject).toBe("فيزياء");
    expect(p.examDate).toBeNull();
    expect(p.targetGrade).toBeNull();
    expect(missingExamFields(p)).toEqual(["تاريخ الامتحان"]);
  });

  it("تاريخ بصيغة خاطئة أو خيالي ⇒ null (تحقق الكود فوق الموديل)", () => {
    expect(parseExamFields({ examDate: "15 يناير" }).examDate).toBeNull();
    expect(parseExamFields({ examDate: "2026-13-40" }).examDate).toBeNull();
    expect(parseExamFields({ examDate: 12345 }).examDate).toBeNull();
  });

  it("ناتج مكسور بالكامل — كائن غريب أو null ⇒ كل الحقول null", () => {
    expect(parseExamFields(null).subject).toBeNull();
    expect(parseExamFields([1, 2]).subject).toBeNull();
    expect(parseExamFields("امتحان تحليل").subject).toBeNull();
  });

  it("حدود آمنة — نصوص طويلة تتقص وعدد محاضرات غير منطقي يُرفض", () => {
    const p = parseExamFields({
      subject: "م".repeat(500),
      lectureCount: 99999,
    });
    expect(p.subject?.length).toBe(120);
    expect(p.lectureCount).toBeNull();
  });
});
