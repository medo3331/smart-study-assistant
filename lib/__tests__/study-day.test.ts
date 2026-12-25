/* ============================================================================
   ⏱️ My Study Day — pure tests (Phase 2)
   ========================================================================== */
import { describe, it, expect } from "vitest";

import {
  heartbeatDeltaSeconds,
  formatDuration,
  suggestBreak,
  buildStudyTasks,
  daySummary,
  type SessionRow,
} from "../study-day";

describe("heartbeatDeltaSeconds — الحقيقة سيرفر فقط", () => {
  it("نبضة عادية (45 ثانية) بتتحسب كاملة", () => {
    expect(heartbeatDeltaSeconds(1000, 1000 + 45_000)).toBe(45);
  });

  it("تاب منسي مفتوح (ساعة) بيتقصف على السقف", () => {
    expect(heartbeatDeltaSeconds(1000, 1000 + 3_600_000)).toBe(120);
  });

  it("ساعة الكلاينت متأخرة (سالب) ⇒ صفر — مفيش وقت مخترع", () => {
    expect(heartbeatDeltaSeconds(2000, 1000)).toBe(0);
  });

  it("مدخلات مش أرقام ⇒ صفر", () => {
    expect(heartbeatDeltaSeconds(NaN, 1000)).toBe(0);
    expect(heartbeatDeltaSeconds(1000, Infinity)).toBe(0);
  });
});

describe("formatDuration / suggestBreak", () => {
  it("أقل من ساعة ⇒ دقايق وثواني", () => {
    expect(formatDuration(45 * 60 + 30)).toBe("45:30");
  });
  it("أكبر من ساعة ⇒ ساعات", () => {
    expect(formatDuration(2 * 3600 + 15 * 60)).toBe("02:15:00");
  });

  it("الاستراحة بتتقترح بعد 50 دقيقة ولفترة قصيرة بس", () => {
    expect(suggestBreak(30 * 60).due).toBe(false); // 30 د
    expect(suggestBreak(50 * 60).due).toBe(true); // 50 د
    expect(suggestBreak(52 * 60).due).toBe(true); // لسه في نافذة الاقتراح
    expect(suggestBreak(57 * 60).due).toBe(false); // فاتت النافذة
    expect(suggestBreak(100 * 60).due).toBe(true); // الدورة التانية (100 = 2×50)
  });
});

describe("buildStudyTasks", () => {
  const days = [
    { id: "f", title: "مستقبلية", description: "", lectureIds: ["L1"], isDone: false, studyDate: "2026-06-12" },
    { id: "o", title: "متأخرة", description: "", lectureIds: ["L2"], isDone: false, studyDate: "2026-06-08" },
    { id: "t", title: "النهاردة", description: "", lectureIds: ["L3"], isDone: false, studyDate: "2026-06-10" },
    { id: "q", title: "امتحان", description: "", lectureIds: [], isDone: false, studyDate: "2026-06-10", kind: "quiz" },
  ];

  it("الترتيب: متأخرة ← النهاردة ← مستقبلية، والـquiz مش مهمة مذاكرة", () => {
    const tasks = buildStudyTasks(days, "2026-06-10");
    expect(tasks.map((t) => t.dayId)).toEqual(["o", "t", "f"]);
    expect(tasks.map((t) => t.bucket)).toEqual(["overdue", "today", "upcoming"]);
  });
});

describe("daySummary — أرقام صادقة من الجلسات", () => {
  const sessions: SessionRow[] = [
    { id: "s1", dayId: "d1", status: "completed", activeSeconds: 1800, sessionDate: "2026-06-10" },
    { id: "s2", dayId: "d2", status: "active", activeSeconds: 900, sessionDate: "2026-06-10" },
    { id: "s3", dayId: "d3", status: "completed", activeSeconds: 6000, sessionDate: "2026-06-09" },
  ];

  it("مجموع النهاردة بس + الجلسة النشطة للاستئناف", () => {
    const s = daySummary(sessions, "2026-06-10");
    expect(s.totalSeconds).toBe(2700);
    expect(s.sessions).toBe(2);
    expect(s.activeSession?.id).toBe("s2");
  });

  it("جلسة نشطة من مبارح (اتسبت) بتظهر للاستئناف — مش بتتحسب في النهاردة", () => {
    const s = daySummary([sessions[2].status === "completed" ? { id: "s4", dayId: "d9", status: "active", activeSeconds: 300, sessionDate: "2026-06-09" } : sessions[2]], "2026-06-10");
    expect(s.totalSeconds).toBe(0);
    expect(s.activeSession?.id).toBe("s4");
  });
});
