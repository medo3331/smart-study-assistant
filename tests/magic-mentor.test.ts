// tests/magic-mentor.test.ts
//
// 🎓 المرشد الأكاديمي — إرشاد المنصة وتطوير المستوى على مقاس حالة الطالب.

import { describe, it, expect } from "vitest";
import {
  buildMentorDirective,
  mentorSituationLine,
  PLATFORM_PAGES,
} from "@/lib/magic/mentor";

const base = {
  hasMaterials: true,
  hasPlan: false,
  tasksCount: 0,
  hasLearningGoal: true,
  hasWeaknesses: false,
};

describe("خريطة المنصة", () => {
  it("صفحات المنصة الأساسية موجودة بمسارات حقيقية", () => {
    const hrefs = PLATFORM_PAGES.map((p) => p.href);
    expect(hrefs).toContain("/workspace");
    expect(hrefs).toContain("/dashboard/planner");
    expect(hrefs).toContain("/exams");
    expect(hrefs).toContain("/notes");
    expect(hrefs).toContain("/games");
    expect(hrefs).toContain("/store");
  });

  it("كل صفحة ليها حالة وميزة — الإرشاد بالميزة مش بالرابط", () => {
    for (const p of PLATFORM_PAGES) {
      expect(p.label.length).toBeGreaterThan(2);
      expect(p.when.length).toBeGreaterThan(5);
      expect(p.value.length).toBeGreaterThan(5);
    }
  });
});

describe("mentorSituationLine — الإرشاد على مقاس الحالة", () => {
  it("طالب جديد بدون ملفات — أول خطوة الرفع", () => {
    const line = mentorSituationLine({ ...base, hasMaterials: false });
    expect(line).toContain("رفع أول محاضرة");
  });

  it("عنده محتوى من غير خطة ولا مهام — جاهز للتنظيم", () => {
    const line = mentorSituationLine(base);
    expect(line).toContain("خطة ولا مهام");
  });

  it("ماشي في خطة — تتابع وتزود التحدي", () => {
    const line = mentorSituationLine({ ...base, hasPlan: true });
    expect(line).toContain("خطة امتحان");
  });

  it("عنده مهام — تتابعها وتحولها لتقدم", () => {
    const line = mentorSituationLine({ ...base, tasksCount: 3 });
    expect(line).toContain("مهام");
  });
});

describe("buildMentorDirective", () => {
  it("البلوك فيه خريطة المنصة كاملة بقواعد الإرشاد", () => {
    const d = buildMentorDirective(base);
    expect(d).toContain("المرشد الأكاديمي");
    expect(d).toContain("/workspace");
    expect(d).toContain("خطوة واحدة في كل رد");
    expect(d).toContain("الميزة مش بالرابط الجاف");
  });

  it("سطر الوضع بيدخل جوه البلوك", () => {
    expect(buildMentorDirective({ ...base, hasMaterials: false })).toContain("لسه مرفعش أي ملفات");
    expect(buildMentorDirective({ ...base, hasPlan: true })).toContain("ماشي في خطة امتحان");
  });

  it("هدف الطالب بيتبني عليه — الهدف في دماغ المرشد", () => {
    const d = buildMentorDirective({ ...base, hasLearningGoal: true });
    expect(d).toContain("هدفه");
  });
});
