// tests/magic-proactive.test.ts
//
// 🔔 المرحلة 4 — محرك القرار الاستباقي (pure): القواعد + الـ cooldowns
//    + السقف. نفس منهج greeting/badges — بدون شبكة.

import { describe, it, expect } from "vitest";
import {
  buildProactiveNudges,
  PROACTIVE_MAX_PER_SEND,
  type ProactiveSnapshot,
} from "@/lib/magic/proactive";

const today = "2026-11-29";

const baseSnapshot: ProactiveSnapshot = {
  today,
  streak: 0,
  daysSinceStudy: null,
  activePlan: null,
  openTasks: [],
};

describe("buildProactiveNudges — القواعد", () => {
  it("امتحان بعد 2 أيام ⇒ exam_countdown", () => {
    const out = buildProactiveNudges(
      { ...baseSnapshot, activePlan: { subject: "الفيزياء", daysLeft: 2, todayTaskTitle: null } },
      {}
    );
    expect(out.some((n) => n.kind === "exam_countdown")).toBe(true);
  });

  it("امتحان بعد 5 أيام أو امتحان النهارده ⇒ لا تنبيه عدّ تنازلي", () => {
    for (const daysLeft of [5, 0, -1]) {
      const out = buildProactiveNudges(
        { ...baseSnapshot, activePlan: { subject: "الفيزياء", daysLeft, todayTaskTitle: null } },
        {}
      );
      expect(out.some((n) => n.kind === "exam_countdown")).toBe(false);
    }
  });

  it("مهمة عدّى ميعادها ⇒ task_overdue بمحتوى إيجابي", () => {
    const out = buildProactiveNudges(
      { ...baseSnapshot, openTasks: [{ title: "مراجعة OSI", dueDate: "2026-11-27", priority: 1 }] },
      {}
    );
    const nudge = out.find((n) => n.kind === "task_overdue");
    expect(nudge).toBeDefined();
    expect(nudge!.body).toContain("مراجعة OSI");
  });

  it("سلسلة ≥ 3 وغايب يوم ⇒ streak_rescue — وسلسلة أقل من 3 ⇒ لا", () => {
    const atRisk = buildProactiveNudges({ ...baseSnapshot, streak: 3, daysSinceStudy: 1 }, {});
    expect(atRisk.some((n) => n.kind === "streak_rescue")).toBe(true);
    const low = buildProactiveNudges({ ...baseSnapshot, streak: 2, daysSinceStudy: 1 }, {});
    expect(low.some((n) => n.kind === "streak_rescue")).toBe(false);
  });

  it("غياب ≥ 4 أيام ⇒ absence_comeback بلطف", () => {
    const out = buildProactiveNudges({ ...baseSnapshot, daysSinceStudy: 5 }, {});
    const nudge = out.find((n) => n.kind === "absence_comeback");
    expect(nudge).toBeDefined();
    expect(nudge!.body).toContain("5");
  });

  it("مفيش تنبيهات ⇒ daily_plan بمهمة الخطة أو أول مهمة مفتوحة", () => {
    const fromPlan = buildProactiveNudges(
      { ...baseSnapshot, activePlan: { subject: "كيميا", daysLeft: 10, todayTaskTitle: "محاضرة الخلية" } },
      {}
    );
    expect(fromPlan[0]?.kind).toBe("daily_plan");
    expect(fromPlan[0]?.body).toContain("محاضرة الخلية");

    const fromTasks = buildProactiveNudges(
      { ...baseSnapshot, openTasks: [{ title: "حل تمارين", dueDate: null, priority: 1 }] },
      {}
    );
    expect(fromTasks[0]?.kind).toBe("daily_plan");
    expect(fromTasks[0]?.body).toContain("حل تمارين");
  });

  it("مفيش أي دليل ⇒ صفر رسايل (مفيش دليل = مفيش إزعاج)", () => {
    expect(buildProactiveNudges(baseSnapshot, {})).toEqual([]);
  });
});

describe("buildProactiveNudges — cooldowns والسقف", () => {
  it("نوع اتبعت النهارده (cooldown 1) ما يتبعتش تاني في نفس اليوم", () => {
    const snapshot = { ...baseSnapshot, activePlan: { subject: "فيزياء", daysLeft: 2, todayTaskTitle: null } };
    const out = buildProactiveNudges(snapshot, { exam_countdown: today });
    expect(out.some((n) => n.kind === "exam_countdown")).toBe(false);
  });

  it("نوع اتبعت قبل 3 أيام مع cooldown 1 بيرجع", () => {
    const snapshot = { ...baseSnapshot, activePlan: { subject: "فيزياء", daysLeft: 2, todayTaskTitle: null } };
    const out = buildProactiveNudges(snapshot, { exam_countdown: "2026-11-26" });
    expect(out.some((n) => n.kind === "exam_countdown")).toBe(true);
  });

  it("absence_comeback cooldown 3 — اتبعت إمبارح ما يرجعش", () => {
    const snapshot = { ...baseSnapshot, daysSinceStudy: 6 };
    const out = buildProactiveNudges(snapshot, { absence_comeback: "2026-11-28" });
    expect(out.some((n) => n.kind === "absence_comeback")).toBe(false);
  });

  it("الأولوية: امتحان قبل المهمة المتأخرة قبل السلسلة", () => {
    const out = buildProactiveNudges(
      {
        ...baseSnapshot,
        streak: 4,
        daysSinceStudy: 2,
        activePlan: { subject: "أحياء", daysLeft: 1, todayTaskTitle: null },
        openTasks: [{ title: "واجب", dueDate: "2026-11-26", priority: 2 }],
      },
      {}
    );
    expect(out[0].kind).toBe("exam_countdown");
    expect(out[1].kind).toBe("task_overdue");
    // streak_rescue (نفس أولوية task_overdue) بيقطعه السقف — ده المطلوب.
    expect(out.some((n) => n.kind === "streak_rescue")).toBe(false);
  });

  it(`السقف ${PROACTIVE_MAX_PER_SEND} رسايل في الإرسال الواحد`, () => {
    const out = buildProactiveNudges(
      {
        ...baseSnapshot,
        streak: 5,
        daysSinceStudy: 2,
        activePlan: { subject: "أحياء", daysLeft: 2, todayTaskTitle: null },
        openTasks: [{ title: "واجب", dueDate: "2026-11-25", priority: 1 }],
      },
      {}
    );
    expect(out.length).toBeLessThanOrEqual(PROACTIVE_MAX_PER_SEND);
    expect(out.length).toBe(2);
  });
});
