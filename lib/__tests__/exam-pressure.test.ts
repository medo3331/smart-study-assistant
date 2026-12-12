import { describe, expect, it } from "vitest";

import {
  examPressureMode,
  lectureExamPressure,
} from "../exam-pressure";

describe("examPressureMode", () => {
  it("مفيش خطة ⇒ normal بلا ادعاء ضغط ولا شارة", () => {
    const p = examPressureMode(null);
    expect(p.mode).toBe("normal");
    expect(p.directive).toBe("");
    expect(p.label).toBeNull();
    expect(p.message).toBeNull();
  });

  it("≥7 أيام ⇒ normal", () => {
    expect(examPressureMode(7).mode).toBe("normal");
    expect(examPressureMode(30).mode).toBe("normal");
  });

  it("3–6 أيام ⇒ pressure بتوجيه تثبيت وشارة", () => {
    const p = examPressureMode(5);
    expect(p.mode).toBe("pressure");
    expect(p.directive).toContain("ضغط الامتحان");
    expect(p.label).toContain("وضع الضغط");
    expect(p.daysLeft).toBe(5);
  });

  it("≤2 يوم ⇒ last_chance — زتونة إنقاذ", () => {
    const p = examPressureMode(1);
    expect(p.mode).toBe("last_chance");
    expect(p.directive).toContain("آخر لحظة");
    expect(p.label).toContain("آخر لحظة");
  });

  it("الامتحان فات (سالب) برضه last_chance — لسه بيذاكر", () => {
    expect(examPressureMode(-1).mode).toBe("last_chance");
  });
});

describe("lectureExamPressure", () => {
  const today = "2026-01-15";

  it("أقرب امتحان هو الحاكم (min daysLeft)", async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            contains: async () => ({
              data: [
                { exam_plans: { exam_date: "2026-01-25" } }, // 10 أيام
                { exam_plans: { exam_date: "2026-01-17" } }, // يومين
              ],
              error: null,
            }),
          }),
        }),
      }),
    } as never;
    const p = await lectureExamPressure(supabase, "u1", "lec1", today);
    expect(p.mode).toBe("last_chance");
    expect(p.daysLeft).toBe(2);
  });

  it("مفيش صفوف ⇒ normal", async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            contains: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    } as never;
    const p = await lectureExamPressure(supabase, "u1", "lec1", today);
    expect(p.mode).toBe("normal");
    expect(p.daysLeft).toBeNull();
  });

  it("فشل القراءة ⇒ fail-open إلى normal", async () => {
    const supabase = {
      from: () => {
        throw new Error("db down");
      },
    } as never;
    const p = await lectureExamPressure(supabase, "u1", "lec1", today);
    expect(p.mode).toBe("normal");
  });

  it("تاريخ مشوه يُتجاهل والباقي يحكم", async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            contains: async () => ({
              data: [
                { exam_plans: { exam_date: "not-a-date" } },
                { exam_plans: { exam_date: "2026-01-18" } }, // 3 أيام
              ],
              error: null,
            }),
          }),
        }),
      }),
    } as never;
    const p = await lectureExamPressure(supabase, "u1", "lec1", today);
    expect(p.mode).toBe("pressure");
    expect(p.daysLeft).toBe(3);
  });
});
