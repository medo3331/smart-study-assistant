import { describe, expect, it } from "vitest";

import {
  estimateLessonMinutes,
  lessonProgressPercent,
  suggestJourneyStep,
} from "@/lib/lesson/lesson-progress";

describe("lessonProgressPercent", () => {
  it("صفر لما مفيش أي مصدر", () => {
    expect(lessonProgressPercent({ unitsTotal: 0, unitsDone: 0, checkpointsTotal: 0, checkpointsCorrect: 0, completed: false })).toBe(0);
  });

  it("مصدر واحد متاح ياخد 100% لو اكتمل (إعادة توزيع الأوزان)", () => {
    // مفيش غير الإكمال — مصدر واحد بيمثل الصفحة كلها.
    expect(lessonProgressPercent({ unitsTotal: 0, unitsDone: 0, checkpointsTotal: 0, checkpointsCorrect: 0, completed: true })).toBe(100);
  });

  it("الشرائح لوحدها: نصهم مفهوم = 50%", () => {
    expect(lessonProgressPercent({ unitsTotal: 10, unitsDone: 5, checkpointsTotal: 0, checkpointsCorrect: 0, completed: false })).toBe(50);
  });

  it("دمج الشرائح + أسئلة الأقسام + الإكمال", () => {
    // units 10/10 (0.5) + checkpoints 4/4 (0.3) + completed (0.2) = 100
    expect(lessonProgressPercent({ unitsTotal: 10, unitsDone: 10, checkpointsTotal: 4, checkpointsCorrect: 4, completed: true })).toBe(100);
    // units 10/10 (0.5) + checkpoints 0/4 (0) + completed (0.2) → 0.7/1.0 = 70
    expect(lessonProgressPercent({ unitsTotal: 10, unitsDone: 10, checkpointsTotal: 4, checkpointsCorrect: 0, completed: true })).toBe(70);
  });

  it("القيم التالفة تتقص (done > total ⇒ كأنهم كلهم)", () => {
    expect(lessonProgressPercent({ unitsTotal: 4, unitsDone: 99, checkpointsTotal: 0, checkpointsCorrect: 0, completed: false })).toBe(100);
    expect(lessonProgressPercent({ unitsTotal: -3, unitsDone: 2, checkpointsTotal: -1, checkpointsCorrect: 5, completed: false })).toBe(0);
  });
});

describe("estimateLessonMinutes", () => {
  it("تقدير من الشرائح والأقسام + تقريب لأقرب 5", () => {
    // 4 شرائح × 2 + 3 أقسام × 3 = 17 ⇒ مقرّب 15
    expect(estimateLessonMinutes({ unitsTotal: 4, sectionsCount: 3 })).toBe(15);
  });

  it("الحد الأدنى 10 دقايق", () => {
    expect(estimateLessonMinutes({ unitsTotal: 0, sectionsCount: 0 })).toBe(10);
  });

  it("الحد الأقصى 90 دقيقة", () => {
    expect(estimateLessonMinutes({ unitsTotal: 60, sectionsCount: 20 })).toBe(90);
  });
});

describe("suggestJourneyStep", () => {
  const base = { unitsTotal: 0, unitsDone: 0, checkpointsTotal: 0, checkpointsCorrect: 0, completed: false };

  it("مفيش بداية ⇒ ابدأ الدرس", () => {
    expect(suggestJourneyStep(base)).toBe("start");
  });

  it("الفهم لسه شغّال ⇒ افهم", () => {
    expect(suggestJourneyStep({ ...base, unitsTotal: 10, unitsDone: 3 })).toBe("learn");
  });

  it("الفهم اكتمل ⇒ اختبر فهمك", () => {
    expect(suggestJourneyStep({ ...base, unitsTotal: 10, unitsDone: 10 })).toBe("practice");
    expect(suggestJourneyStep({ ...base, checkpointsTotal: 4, checkpointsCorrect: 4 })).toBe("practice");
  });

  it("الدرس مكتمل ⇒ أنهِ الدرس (مراجعة)", () => {
    expect(suggestJourneyStep({ ...base, completed: true })).toBe("finish");
  });

  it("بدون مادة: أسئلة الأقسام هي مصدر التقدم", () => {
    expect(suggestJourneyStep({ ...base, checkpointsTotal: 5, checkpointsCorrect: 2 })).toBe("practice");
  });
});
