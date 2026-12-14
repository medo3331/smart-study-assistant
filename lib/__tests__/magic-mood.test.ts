import { describe, it, expect } from "vitest";
import { magicMood } from "@/lib/magic/mood";

const base = {
  daysLeft: 10,
  completedToday: 0,
  overdueDays: 0,
  minutesThisWeek: 300,
  progressPct: 40,
};

describe("magicMood", () => {
  it("ليلة الامتحان مع إنجاز → فرحة مركزة", () => {
    const m = magicMood({ ...base, daysLeft: 1, completedToday: 1 });
    expect(m.kind).toBe("exam_eve");
    expect(m.message).toContain("مبسوط");
  });

  it("ليلة الامتحان من غير إنجاز → طلب حاجة صغيرة واحدة", () => {
    const m = magicMood({ ...base, daysLeft: 0 });
    expect(m.kind).toBe("exam_eve");
    expect(m.message).toContain("حاجة واحدة");
  });

  it("خلّص درس النهاردة → هياج فرحة بعدد الدروس", () => {
    const m = magicMood({ ...base, completedToday: 2 });
    expect(m.kind).toBe("hyped");
    expect(m.message).toContain("2 دروس");
  });

  it("متأخر يوم → قلق بلطف بلا لوم", () => {
    const m = magicMood({ ...base, overdueDays: 1 });
    expect(m.kind).toBe("worried");
    expect(m.message).toContain("مفيش لوم");
  });

  it("متأخر 3 أيام → يذكر عدد الأيام", () => {
    const m = magicMood({ ...base, overdueDays: 3 });
    expect(m.message).toContain("3 أيام");
  });

  it("أسبوع صفر مذاكرة → حزن ودعوة لحاجة صغيرة", () => {
    const m = magicMood({ ...base, minutesThisWeek: 0 });
    expect(m.kind).toBe("sad");
    expect(m.message).toContain("٣٠ دقيقة");
  });

  it("ماشي صح → تشجيع هادي بنسبة الإنجاز", () => {
    const m = magicMood({ ...base, minutesThisWeek: 240, progressPct: 55 });
    expect(m.kind).toBe("happy");
    expect(m.message).toContain("55%");
  });

  it("الأولوية: ليلة الامتحان تغلب التأخر", () => {
    const m = magicMood({ ...base, daysLeft: 2, overdueDays: 2 });
    expect(m.kind).toBe("exam_eve");
  });
});
