import { describe, expect, it } from "vitest";
import {
  coveredGoalSections,
  formatClock,
  POMODORO_BREAK_SECONDS,
  POMODORO_FOCUS_SECONDS,
  readStudySession,
  startStudySession,
  tickStudySession,
} from "../study-session";

const base = startStudySession(["sec-0-a", "sec-1-b"], true);

describe("readStudySession", () => {
  it("يرجّع null لأي شكل تالف", () => {
    expect(readStudySession(null)).toBeNull();
    expect(readStudySession({})).toBeNull();
    expect(readStudySession({ goal: "x", startedAt: "2026-01-01" })).toBeNull();
    expect(readStudySession({ goal: [1, 2], startedAt: "2026-01-01" })).toMatchObject({ goal: [] });
  });

  it("يرجّع جلسة صالحة بقيم مضمونة", () => {
    const session = readStudySession({ goal: ["sec-0-a"], startedAt: "2026-01-01T00:00:00Z", focusSeconds: -5, phase: "break", phaseRemaining: 99999 });
    expect(session).toMatchObject({ focusSeconds: 0, phase: "break", phaseRemaining: 99999 });
  });
});

describe("tickStudySession", () => {
  it("التاب مخفي ⇒ العدّاد ما يتحركش", () => {
    const { session, event } = tickStudySession({ ...base, focusSeconds: 100 }, { visible: false });
    expect(session.focusSeconds).toBe(100);
    expect(event).toBeNull();
  });

  it("التاب ظاهر وطور تركيز ⇒ عدّاد المذاكرة الفعلية بيزيد", () => {
    const { session } = tickStudySession({ ...base, focusSeconds: 100 }, { visible: true, seconds: 5 });
    expect(session.focusSeconds).toBe(105);
  });

  it("انتهاء التركيز (بومودورو) ⇒ راحة + بومودورو مكتمل", () => {
    const session = { ...base, phaseRemaining: 1, focusSeconds: 0 };
    const result = tickStudySession(session, { visible: true });
    expect(result.event).toBe("focus-done");
    expect(result.session.phase).toBe("break");
    expect(result.session.phaseRemaining).toBe(POMODORO_BREAK_SECONDS);
    expect(result.session.completedFocusRounds).toBe(1);
  });

  it("انتهاء الراحة ⇒ تركيز جديد", () => {
    const { session, event } = tickStudySession(
      { ...base, phase: "break", phaseRemaining: 1, completedFocusRounds: 1 },
      { visible: true }
    );
    expect(event).toBe("break-done");
    expect(session.phase).toBe("focus");
    expect(session.phaseRemaining).toBe(POMODORO_FOCUS_SECONDS);
  });

  it("الوضع الحر (phaseRemaining null) — عدّاد مستمر بدون أطوار", () => {
    const free = startStudySession(["sec-0-a"], false);
    expect(free.phaseRemaining).toBeNull();
    const { session, event } = tickStudySession(free, { visible: true, seconds: 10 });
    expect(event).toBeNull();
    expect(session.focusSeconds).toBe(10);
    expect(session.phaseRemaining).toBeNull();
  });

  it("الراحة مخفية ما بتعدّيش", () => {
    const { session, event } = tickStudySession({ ...base, phase: "break", phaseRemaining: 100 }, { visible: false });
    expect(event).toBeNull();
    expect(session.phaseRemaining).toBe(100);
  });
});

describe("formatClock", () => {
  it("mm:ss وأقل من صفر ⇒ 0", () => {
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(3700)).toBe("1:01:40");
    expect(formatClock(-5)).toBe("0:00");
  });
});

describe("coveredGoalSections", () => {
  it("بيقطع الهدف بالأقسام اللي الطالب زارها فعلًا", () => {
    const covered = coveredGoalSections(base, new Set(["sec-0-a"]));
    expect(covered).toEqual(["sec-0-a"]);
  });
});
