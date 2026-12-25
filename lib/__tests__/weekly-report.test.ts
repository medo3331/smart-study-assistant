import { describe, it, expect } from "vitest";
import { weeklyReport } from "@/lib/weekly-report";

const NOW = new Date("2026-01-20T12:00:00Z");
const iso = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86400000).toISOString();

describe("weeklyReport", () => {
  it("أسبوع فارغ — أرقام صفرية وحكم بادئ", () => {
    const r = weeklyReport({ sessions: [], attempts: [], daysCompleted: 0 }, NOW);
    expect(r.minutesStudied).toBe(0);
    expect(r.daysActive).toBe(0);
    expect(r.quizzesTaken).toBe(0);
    expect(r.quizPassRate).toBeNull();
    expect(r.avgScore).toBeNull();
    expect(r.verdict).toContain("من غير مذاكرة");
  });

  it("يجمع الدقايق ويتجاهل الجلسات المتروكة والخارج الأسبوع", () => {
    const r = weeklyReport(
      {
        sessions: [
          { startedAt: iso(1), activeSeconds: 1800, status: "completed" }, // 30 د
          { startedAt: iso(2), activeSeconds: 600, status: "completed" }, // 10 د
          { startedAt: iso(2), activeSeconds: 9999, status: "abandoned" }, // متروكة
          { startedAt: iso(30), activeSeconds: 3600, status: "completed" }, // أقدم من الأسبوع
        ],
        attempts: [],
        daysCompleted: 0,
      },
      NOW
    );
    expect(r.minutesStudied).toBe(40);
    expect(r.daysActive).toBe(2);
  });

  it("نسبة نجاح الاختبارات ومتوسط الدرجات", () => {
    const r = weeklyReport(
      {
        sessions: [],
        attempts: [
          { passed: true, scorePct: 80, completedAt: iso(1) },
          { passed: true, scorePct: 70, completedAt: iso(2) },
          { passed: false, scorePct: 40, completedAt: iso(3) },
        ],
        daysCompleted: 0,
      },
      NOW
    );
    expect(r.quizzesTaken).toBe(3);
    expect(r.quizPassRate).toBe(67);
    expect(r.avgScore).toBe(63);
  });

  it("مذاكرة كويسة بس نجاح ضعيف → حكم يوجه للمراجعة", () => {
    const r = weeklyReport(
      {
        sessions: [
          { startedAt: iso(1), activeSeconds: 5400, status: "completed" },
          { startedAt: iso(2), activeSeconds: 3600, status: "completed" },
        ],
        attempts: [
          { passed: false, scorePct: 40, completedAt: iso(1) },
          { passed: false, scorePct: 50, completedAt: iso(2) },
        ],
        daysCompleted: 0,
      },
      NOW
    );
    expect(r.quizPassRate).toBe(0);
    expect(r.verdict).toContain("الفهم مش ثابت");
  });

  it("مذاكرة واختبارات كويسة → حكم إيجابي صادق", () => {
    const r = weeklyReport(
      {
        sessions: [
          { startedAt: iso(1), activeSeconds: 5400, status: "completed" },
          { startedAt: iso(2), activeSeconds: 3600, status: "completed" },
          { startedAt: iso(3), activeSeconds: 3600, status: "completed" },
        ],
        attempts: [
          { passed: true, scorePct: 85, completedAt: iso(1) },
          { passed: true, scorePct: 90, completedAt: iso(2) },
        ],
        daysCompleted: 2,
      },
      NOW
    );
    expect(r.verdict).toContain("أسبوع قوي");
  });
});
