/**
 * ⚡ اختبارات زنقة الفاينل — منطق الخطورة والترتيب والجاهزية (pure).
 *
 * يثبت:
 *   1) عتبات الخطورة (حرج ≤3، ضغط ≤7) — نفس عتبة quarantine في الreplanner.
 *   2) الترتيب: الأخطر فوق، وفي نفس المستوى الأقرب امتحاناً.
 *   3) الجاهزية رقم صادق = متوسط نسبة الأيام المنجزة — لا اختراع درجات.
 *   4) مهمة النهاردة: يوم النهاردة، وإلا أحدث يوم فات ما اتعملش (isLate).
 *   5) مفيش خطط ⇒ readiness null مش صفر (صفر يعني «بدأت وخسرت»).
 */

import { describe, it, expect } from "vitest";

import {
  survivalRisk,
  toSurvivalSubject,
  survivalOverview,
  RISK_LABEL,
} from "../final-survival";
import type { ExamPlan, ExamPlanDay } from "../exam-plans";

const TODAY = "2026-12-20";

function day(
  n: number,
  date: string,
  kind: ExamPlanDay["kind"] = "content",
  isDone = false,
  lectureIds: string[] = []
): ExamPlanDay {
  return {
    id: `d${n}`,
    dayNumber: n,
    studyDate: date,
    kind,
    title: `يوم ${n}`,
    description: "",
    isDone,
    lectureIds,
    documentIds: [],
  };
}

function plan(
  subject: string,
  examDate: string,
  days: ExamPlanDay[]
): ExamPlan {
  return {
    id: `p-${subject}`,
    subject,
    examDate,
    sourceText: null,
    isArchived: false,
    createdAt: "2026-12-01",
    days,
  };
}

describe("survivalRisk — عتبات الخطورة", () => {
  it("حرج ≤ 3 أيام (نفس عتبة quarantine في الreplanner)", () => {
    expect(survivalRisk(0)).toBe("critical");
    expect(survivalRisk(3)).toBe("critical");
  });

  it("ضغط من 4 إلى 7 أيام", () => {
    expect(survivalRisk(4)).toBe("pressure");
    expect(survivalRisk(7)).toBe("pressure");
  });

  it("عادي فوق 7 أيام", () => {
    expect(survivalRisk(8)).toBe("normal");
    expect(survivalRisk(30)).toBe("normal");
  });
});

describe("toSurvivalSubject — مادة واحدة", () => {
  it("يوم النهاردة هو المهمة — ومفيش تأخر", () => {
    const p = plan("فيزياء", "2026-12-25", [
      day(1, "2026-12-20", "content", false, ["L1"]),
      day(2, "2026-12-21", "content"),
      day(3, "2026-12-24", "review"),
      day(4, "2026-12-25", "quiz"),
    ]);
    const s = toSurvivalSubject(p, TODAY);
    expect(s.daysLeft).toBe(5);
    expect(s.risk).toBe("pressure");
    expect(s.todaysTask?.id).toBe("d1");
    expect(s.isLate).toBe(false);
    expect(s.lectureCount).toBe(1);
  });

  it("يوم فات وما اتعملش ⇒ هو المهمة و isLate=true", () => {
    const p = plan("رياضة", "2026-12-28", [
      day(1, "2026-12-18", "content", true),
      day(2, "2026-12-19", "content", false),
      day(3, "2026-12-20", "content", false),
    ]);
    const s = toSurvivalSubject(p, TODAY);
    // يوم النهاردة (d3) موجود فبيتفضّل عليه — d2 هي المتأخرة
    expect(s.todaysTask?.id).toBe("d3");
    expect(s.isLate).toBe(false);

    const p2 = plan("رياضة", "2026-12-28", [
      day(1, "2026-12-18", "content", true),
      day(2, "2026-12-19", "content", false),
    ]);
    const s2 = toSurvivalSubject(p2, TODAY);
    expect(s2.todaysTask?.id).toBe("d2");
    expect(s2.isLate).toBe(true);
  });

  it("الجاهزية نسبة منجز فقط — 2 من 4 = 50%", () => {
    const p = plan("كيمياء", "2026-12-30", [
      day(1, "2026-12-20", "content", true),
      day(2, "2026-12-21", "content", true),
      day(3, "2026-12-22", "review"),
      day(4, "2026-12-30", "quiz"),
    ]);
    expect(toSurvivalSubject(p, TODAY).progress).toBe(50);
  });
});

describe("survivalOverview — اللوحة", () => {
  it("الأخطر فوق: حرج قبل ضغط قبل عادي، والأقرب امتحاناً داخل نفس المستوى", () => {
    const normal = plan("تاريخ", "2027-01-15", [day(1, "2027-01-15", "quiz")]);
    const critical = plan("فيزياء", "2026-12-22", [day(1, "2026-12-22", "quiz")]);
    const pressure = plan("رياضة", "2026-12-27", [day(1, "2026-12-27", "quiz")]);
    const criticalLater = plan("كيمياء", "2026-12-23", [day(1, "2026-12-23", "quiz")]);

    const o = survivalOverview([normal, pressure, criticalLater, critical], TODAY);
    expect(o.subjects.map((s) => s.plan.subject)).toEqual([
      "فيزياء", // حرج والأقرب
      "كيمياء", // حرج بعده
      "رياضة", // ضغط
      "تاريخ", // عادي
    ]);
    expect(o.nearest?.plan.subject).toBe("فيزياء");
  });

  it("الجاهزية الإجمالية متوسط المواد — ورقم صادق", () => {
    const a = plan("أ", "2026-12-25", [
      day(1, "2026-12-20", "content", true),
      day(2, "2026-12-21", "quiz"),
    ]); // 50%
    const b = plan("ب", "2026-12-26", [
      day(1, "2026-12-20", "content", true),
      day(2, "2026-12-21", "content", true),
      day(3, "2026-12-22", "quiz"),
    ]); // 66%
    const o = survivalOverview([a, b], TODAY);
    expect(o.readiness).toBe(Math.round((50 + 67) / 2)); // 59 — متوسط مقرّب صادق
  });

  it("مفيش خطط ⇒ readiness null مش صفر — مفيش خطط مش معناه خسرت", () => {
    const o = survivalOverview([], TODAY);
    expect(o.subjects).toHaveLength(0);
    expect(o.readiness).toBeNull();
    expect(o.nearest).toBeNull();
    expect(o.totalLectures).toBe(0);
  });
});

describe("RISK_LABEL — عربي جاهز للعرض", () => {
  it("الأسماء الثلاثة موجودة وغير فاضية", () => {
    expect(RISK_LABEL.critical).toBe("حرج");
    expect(RISK_LABEL.pressure).toBe("ضغط");
    expect(RISK_LABEL.normal).toBe("عادي");
  });
});
