/**
 * ⚡ اختبارات إعادة التوزيع التكيفي — زنقة الفاينل (pure).
 *
 * يثبت:
 *   1) مفيش أيام متأخرة ⇒ changed:false ورسالة null (مش هنلمس الجدول بلا داعي).
 *   2) الأيام المتأخرة توزّع بالتساوي من النهاردة، والترتيب محفوظ.
 *   3) يوم الاختبار (quiz) وما تتحركش، ويوم المنجز وما تتحركش.
 *   4) مفيش مساحة (الامتحان النهاردة أو فات) ⇒ changed:false برسالة صادقة.
 *   5) إعادة التوزيع ما تمسّش مواعيد أيام النهاردة والمستقبل.
 */

import { describe, it, expect } from "vitest";

import { rescheduleOverdueDays } from "../exam-plans";
import type { ExamPlanDay } from "../exam-plans";

const TODAY = "2026-12-20";
const EXAM = "2026-12-27";

function day(
  n: number,
  date: string,
  kind: ExamPlanDay["kind"] = "content",
  isDone = false
): ExamPlanDay {
  return {
    id: `d${n}`,
    dayNumber: n,
    studyDate: date,
    kind,
    title: `يوم ${n}`,
    description: "",
    isDone,
    lectureIds: [],
    documentIds: [],
  };
}

describe("rescheduleOverdueDays", () => {
  it("مفيش أيام متأخرة ⇒ مفيش تغيير ولا رسالة", () => {
    const days = [
      day(1, "2026-12-20"), // النهاردة
      day(2, "2026-12-22"),
      day(3, "2026-12-24"),
    ];

    const result = rescheduleOverdueDays(days, EXAM, TODAY);

    expect(result.changed).toBe(false);
    expect(result.message).toBeNull();
    expect(result.days).toEqual(days);
  });

  it("يومان متأخران يتوزعان بالتساوي في مساحة 7 أيام مع حفظ الترتيب", () => {
    const days = [
      day(1, "2026-12-15"), // متأخر
      day(2, "2026-12-16"), // متأخر
      day(3, "2026-12-23"),
      day(4, "2026-12-25", "quiz"),
    ];

    const result = rescheduleOverdueDays(days, EXAM, TODAY);

    expect(result.changed).toBe(true);
    expect(result.message).toContain("2");
    // slots = 20..26 (7 أيام) — floor(0*7/2)=0 → 20، floor(1*7/2)=3 → 23
    expect(result.days[0]?.studyDate).toBe("2026-12-20");
    expect(result.days[1]?.studyDate).toBe("2026-12-23");
    // الترتيب الكلي محفوظ
    expect(result.days.map((d) => d.id)).toEqual(["d1", "d2", "d3", "d4"]);
  });

  it("يوم الاختبار (quiz) المتأخر ما يتحركش — امتحانه تجريبي له معنى", () => {
    const days = [day(1, "2026-12-14", "quiz")];

    const result = rescheduleOverdueDays(days, EXAM, TODAY);

    expect(result.changed).toBe(false);
    expect(result.days[0]?.studyDate).toBe("2026-12-14");
  });

  it("يوم المنجز المتأخر ما يتحركش", () => {
    const days = [day(1, "2026-12-14", "content", true)];

    const result = rescheduleOverdueDays(days, EXAM, TODAY);

    expect(result.changed).toBe(false);
    expect(result.days[0]?.studyDate).toBe("2026-12-14");
  });

  it("الامتحان النهاردة ⇒ مفيش مساحة، رسالة صادقة", () => {
    const days = [day(1, "2026-12-15")];

    const result = rescheduleOverdueDays(days, TODAY, TODAY);

    expect(result.changed).toBe(false);
    expect(result.message).not.toBeNull();
  });

  it("الامتحان فات ⇒ مفيش مساحة برضه", () => {
    const days = [day(1, "2026-12-15")];

    const result = rescheduleOverdueDays(days, "2026-12-19", TODAY);

    expect(result.changed).toBe(false);
    expect(result.message).not.toBeNull();
  });

  it("أيام النهاردة والمستقبل ما تتحركش حتى لو فيه متأخرين", () => {
    const days = [
      day(1, "2026-12-16"), // متأخر
      day(2, "2026-12-20"), // النهاردة
      day(3, "2026-12-24"),
    ];

    const result = rescheduleOverdueDays(days, EXAM, TODAY);

    expect(result.changed).toBe(true);
    expect(result.days[1]?.studyDate).toBe("2026-12-20");
    expect(result.days[2]?.studyDate).toBe("2026-12-24");
  });
});
