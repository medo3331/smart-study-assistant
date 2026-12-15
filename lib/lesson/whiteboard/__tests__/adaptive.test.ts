import { describe, expect, it } from "vitest";
import { buildWhiteboardTeachingPlan, PLAN_MAX_CHARS } from "../adaptive";

describe("buildWhiteboardTeachingPlan — السبورة التكيفية", () => {
  it("مادة طبية ⇒ مسار سببي وأيقونات وشعار توضيحي", () => {
    const plan = buildWhiteboardTeachingPlan({
      subject: "طب",
      topic: "دورة الدم",
      sourceText: "المريض بيقدم بأعراض ضيق تنفس والتشخيص يعتمد على فحص القلب والعلاج دوائي",
      level: null,
    });
    expect(plan.profile).toBe("medical");
    expect(plan.planText).toContain("توضيحي تعليمي");
    expect(plan.planText).toContain("icon");
    expect(plan.planText).toContain("الآلية");
  });

  it("مادة رياضيات ⇒ قانون كنص كبير وخطوات مرقمة ومسألة للطالب", () => {
    const plan = buildWhiteboardTeachingPlan({
      subject: "رياضيات",
      topic: "التكامل",
      sourceText: "قانون التكامل: مساحة المنطقة تحت المنحنى يمكن حسابها = مجموع المستطيلات",
      level: null,
    });
    expect(plan.profile).toBe("math");
    expect(plan.planText).toContain("نص كبير");
    expect(plan.planText).toContain("مسألة للطالب");
  });

  it("موضوع برمجة في مادة محايدة ⇒ بروفايل cs بتتبع التنفيذ", () => {
    const plan = buildWhiteboardTeachingPlan({
      subject: null,
      topic: "خوارزميات البحث binary search",
      sourceText: "const result = function search(arr, target) { return ... }",
      level: null,
    });
    expect(plan.profile).toBe("cs");
    expect(plan.planText).toContain("تتبّع التنفيذ");
  });

  it("مستوى مبتدئ ⇒ تبسيط وجمل قصيرة، متقدم ⇒ عمق أكاديمي", () => {
    const base = { subject: "تاريخ", topic: "الثورة الفرنسية", sourceText: "الثورة الفرنسية 1789 اندلعت بسبب الأزمات" };
    const beginner = buildWhiteboardTeachingPlan({ ...base, level: "beginner" });
    const advanced = buildWhiteboardTeachingPlan({ ...base, level: "advanced" });
    expect(beginner.planText).toContain("جمل قصيرة");
    expect(advanced.planText).toContain("عمق أكاديمي");
    expect(beginner.planText).not.toBe(advanced.planText);
  });

  it("مادة عامة + نص عادي ⇒ خطة بسطر المرحلة المحايد فقط (بدون حشو بروفايل)", () => {
    const plan = buildWhiteboardTeachingPlan({
      subject: "مهارات حياة",
      topic: "إدارة الوقت",
      sourceText: "إدارة الوقت تعني تنظيم المهام اليومية بحسب أولوياتها المختلفة",
      level: null,
    });
    expect(plan.profile).toBe("general");
    expect(plan.planText).toBeTruthy();
    expect(plan.planText).toContain("مش محددة");
    expect(plan.planText).not.toContain("🩺");
  });

  it("نص المادة القصير جدًا ⇒ نوع المحتوى null بصدق (بدون تخمين)", () => {
    const plan = buildWhiteboardTeachingPlan({
      subject: null,
      topic: null,
      sourceText: "قصير",
      level: null,
    });
    expect(plan.contentType).toBeNull();
    expect(plan.profile).toBe("general");
  });

  it("الخطة مضغوطة — داخل السقف", () => {
    const plan = buildWhiteboardTeachingPlan({
      subject: "طب",
      topic: "فسيولوجيا التنفس",
      sourceText: "الرئة والقلب والتشخيص والعلاج والدم والأكسجين ".repeat(200),
      level: "intermediate",
    });
    expect((plan.planText ?? "").length).toBeLessThanOrEqual(PLAN_MAX_CHARS);
  });
});
