import { describe, expect, it } from "vitest";
import {
  extractWeeklyPlanDraft,
  stripWeeklyPlanFence,
  validateWeeklyPlanDraft,
} from "@/lib/agent/weekly-plan-draft";

const validDraft = {
  title: "خطة أسبوع الشبكات",
  subject: "الشبكات",
  startDate: "2027-01-03",
  dailyMinutes: 120,
  days: [
    {
      date: "2027-01-04",
      focus: "الطبقات",
      tasks: [
        { topic: "مراجعة OSI", durationMinutes: 45, startTime: "18:00", priority: "عالية" },
        { topic: "تمرين IP", durationMinutes: 30 },
      ],
    },
    {
      date: "2027-01-03",
      focus: "المقدمة",
      tasks: [{ topic: "فهم Routing", durationMinutes: 60 }],
    },
  ],
  tips: ["خُد استراحة قصيرة"],
};

describe("weekly plan draft", () => {
  it("يستخرج الكتلة ويشيلها من نص الرد", () => {
    const message = `مقدمة\n\`\`\`weekly_plan\n${JSON.stringify(validDraft)}\n\`\`\`\nخاتمة`;
    const extracted = extractWeeklyPlanDraft(message);
    expect(extracted?.draft.title).toBe("خطة أسبوع الشبكات");
    expect(extracted?.draft.days).toHaveLength(2);
    const cleaned = stripWeeklyPlanFence(message);
    expect(cleaned).toContain("مقدمة");
    expect(cleaned).toContain("خاتمة");
    expect(cleaned).not.toContain("weekly_plan");
  });

  it("يرتب الأيام ويحوّل الحقول إلى عقد موحد", () => {
    const result = validateWeeklyPlanDraft(validDraft);
    expect(result.error).toBeNull();
    if (!result.draft) return;
    expect(result.draft.days.map((day) => day.date)).toEqual(["2027-01-03", "2027-01-04"]);
    expect(result.draft.days[1].tasks[0]).toEqual({
      topic: "مراجعة OSI",
      durationMinutes: 45,
      startTime: "18:00",
      priority: "عالية",
    });
  });

  it("يرفض تاريخ مستحيل أو مكرر أو قبل بداية الخطة", () => {
    expect(validateWeeklyPlanDraft({ ...validDraft, startDate: "2027-02-30" }).draft).toBeNull();
    expect(
      validateWeeklyPlanDraft({
        ...validDraft,
        days: [validDraft.days[0], validDraft.days[0]],
      }).draft,
    ).toBeNull();
    expect(
      validateWeeklyPlanDraft({
        ...validDraft,
        startDate: "2027-01-05",
      }).draft,
    ).toBeNull();
  });

  it("يرفض خطة بتتعدّى الوقت المتاح أو وقت غير صالح", () => {
    const overloaded = {
      ...validDraft,
      dailyMinutes: 30,
      days: [validDraft.days[0]],
    };
    expect(validateWeeklyPlanDraft(overloaded).draft).toBeNull();
    const badTime = {
      ...validDraft,
      days: [
        {
          ...validDraft.days[0],
          tasks: [{ topic: "تمرين", durationMinutes: 20, startTime: "25:90" }],
        },
      ],
    };
    expect(validateWeeklyPlanDraft(badTime).draft).toBeNull();
  });

  it("يرفض JSON غير صالح عند الاستخراج", () => {
    expect(extractWeeklyPlanDraft("```weekly_plan\n{not json}\n```")).toBeNull();
    expect(extractWeeklyPlanDraft("رد عادي")).toBeNull();
  });
});
