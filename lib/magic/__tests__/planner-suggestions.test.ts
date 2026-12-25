import { describe, it, expect } from "vitest";
import { buildPlannerSuggestions, MAX_PLANNER_SUGGESTIONS } from "@/lib/magic/planner-suggestions";

const today = "2026-07-22";

describe("buildPlannerSuggestions", () => {
  it("خطة نشطة + مادة ← مهمة النهارده الأول بموعد النهارده وأولوية مهمة", () => {
    const s = buildPlannerSuggestions({
      today,
      subject: "الشبكات",
      todayTask: "مراجعة OSI",
      openTasks: [],
    });
    expect(s[0].id).toBe("plan_today");
    expect(s[0].title).toContain("مراجعة OSI");
    expect(s[0].dueDate).toBe(today);
    expect(s[0].priority).toBe(2);
    expect(s.some((x) => x.id === "subject_review")).toBe(true);
    expect(s.some((x) => x.id === "self_quiz")).toBe(true);
  });

  it("مهمة موجودة أصلاً في القايمة متقترحش تاني — ومفيش finish_open (مكرر مع القايمة)", () => {
    const s = buildPlannerSuggestions({
      today,
      subject: "الشبكات",
      openTasks: ["مراجعة سريعة: الشبكات"],
    });
    // المراجعة دي موجودة في قايمته — منقترحهاش تاني
    expect(s.filter((x) => x.title === "مراجعة سريعة: الشبكات").length).toBe(0);
    // ومفيش اقتراح «خلّص المهمة المفتوحة» — دي شغلة القايمة نفسها مش شغلة الاقتراحات
    expect(s.some((x) => x.id === "finish_open")).toBe(false);
    expect(s.some((x) => x.id === "self_quiz")).toBe(true);
  });

  it("مفيش خطة ولا مادة ولا مهام ← اقتراح بداية آمنة + اختبار", () => {
    const s = buildPlannerSuggestions({ today, openTasks: [] });
    expect(s.some((x) => x.id === "first_upload")).toBe(true);
    expect(s.some((x) => x.id === "self_quiz")).toBe(true);
    expect(s.length).toBe(2);
  });

  it("الحد الأقصى ٣ اقتراحات", () => {
    const s = buildPlannerSuggestions({
      today,
      subject: "الشبكات",
      todayTask: "مراجعة OSI",
      openTasks: ["مهمة أخرى"],
    });
    expect(s.length).toBeLessThanOrEqual(MAX_PLANNER_SUGGESTIONS);
  });
});
