// tests/magic-daily-tasks.test.ts
//
// 📅 مهام اليوم (Duolingo) — 3 مهام على مقاس الطالب: محتوى ← تثبيت ← سلسلة.
// + 🏅 شارة الأسبوع.

import { describe, it, expect } from "vitest";
import {
  buildDailyMissions,
  quizQuestionCount,
  isDailyMissionTitle,
  DAILY_MISSIONS_COUNT,
} from "@/lib/magic/daily-tasks";
import { buildWeeklyBadge, WEEKLY_TASK_TARGET } from "@/lib/magic/badges";

const base = {
  today: "2026-07-20",
  seed: "user-123",
  subject: null,
  planTodayTask: null,
  openTaskTitles: [],
  level: 1,
  missedDays: null,
};

describe("buildDailyMissions", () => {
  it("3 مهام دايمًا — وكلها مسبوقة بـ [يومي]", () => {
    const missions = buildDailyMissions(base);
    expect(missions).toHaveLength(DAILY_MISSIONS_COUNT);
    for (const m of missions) {
      expect(isDailyMissionTitle(m.title)).toBe(true);
      expect(m.reason.length).toBeGreaterThan(3);
      expect([1, 2]).toContain(m.priority);
    }
  });

  it("طالب جديد بدون محتوى ← مهمة رفع محاضرة", () => {
    const missions = buildDailyMissions(base);
    expect(missions[0].title).toContain("ارفع");
  });

  it("مهام الطالب بتتسحب من الخطة والمخطط", () => {
    const missions = buildDailyMissions({
      ...base,
      subject: "الشبكات",
      planTodayTask: "مراجعة OSI Model",
    });
    // مهمة المحتوى فيها نص المهمة أو المادة
    const content = missions[0].title;
    expect(content).toMatch(/OSI|الشبكات|راجع|كمّل|اشتغل/);
    // مهمة التثبيت اختبار على الموضوع
    expect(missions[1].title).toMatch(/أسئلة/);
  });

  it("نفس البذرة = نفس المهام طول اليوم (ثابتة)، وبذور مختلفة = صياغات مختلفة غالبًا", () => {
    const a = buildDailyMissions({ ...base, planTodayTask: "مراجعة OSI" });
    const b = buildDailyMissions({ ...base, planTodayTask: "مراجعة OSI" });
    expect(a.map((m) => m.title)).toEqual(b.map((m) => m.title));

    const titles = new Set(
      Array.from({ length: 10 }, (_, i) =>
        buildDailyMissions({ ...base, seed: `user-${i}`, planTodayTask: "مراجعة OSI" })[0].title,
      ),
    );
    expect(titles.size).toBeGreaterThanOrEqual(2);
  });

  it("مستوى أعلى = أسئلة تثبيت أكتر", () => {
    expect(quizQuestionCount(1)).toBe(5);
    expect(quizQuestionCount(3)).toBe(8);
    expect(quizQuestionCount(6)).toBe(10);
    const low = buildDailyMissions({ ...base, level: 1, planTodayTask: "X" });
    const high = buildDailyMissions({ ...base, level: 6, planTodayTask: "X" });
    const lowCount = low[1].title.match(/(\d+) أسئلة/)?.[1];
    const highCount = high[1].title.match(/(\d+) أسئلة/)?.[1];
    expect(Number(highCount)).toBeGreaterThan(Number(lowCount));
  });

  it("غايب أيام ← مهمة السلسلة بتبقى رجوع للسلسلة", () => {
    const missions = buildDailyMissions({ ...base, missedDays: 4 });
    expect(missions[2].title).toContain("رجّع السلسلة");
    expect(missions[2].reason).toContain("4");
  });

  it("سلسلة شغالة ← مهمة حرس السلسلة", () => {
    const missions = buildDailyMissions({ ...base, missedDays: 0 });
    expect(missions[2].title).toMatch(/حرس السلسلة|خطوة السلسلة|١٥ دقيقة/);
  });

  it("مهمة المحتوى لها أولوية 2 (المهمة) — والتثبيت والسلسلة 1", () => {
    const missions = buildDailyMissions({ ...base, planTodayTask: "مراجعة OSI" });
    expect(missions[0].priority).toBe(2);
    expect(missions[1].priority).toBe(1);
    expect(missions[2].priority).toBe(1);
  });
});

describe("isDailyMissionTitle", () => {
  it("بتعرف مهام اليوم من العناوين العادية", () => {
    expect(isDailyMissionTitle("[يومي] راجع: OSI")).toBe(true);
    expect(isDailyMissionTitle(" [يومي] راجع: OSI")).toBe(true);
    expect(isDailyMissionTitle("راجع OSI")).toBe(false);
  });
});

describe("buildWeeklyBadge — شارة الأسبوع", () => {
  it("الهدف 15 — وتقدم الشارة محسوب صح", () => {
    const badge = buildWeeklyBadge(5);
    expect(badge.target).toBe(WEEKLY_TASK_TARGET);
    expect(badge.done).toBe(5);
    expect(badge.earned).toBe(false);
    expect(badge.progressPercent).toBe(33);
    expect(badge.hint).toContain("١٠");
  });

  it("خلّص الهدف ← شارة مكتسبة 🏅", () => {
    const badge = buildWeeklyBadge(15);
    expect(badge.earned).toBe(true);
    expect(badge.emoji).toBe("🏅");
    expect(badge.progressPercent).toBe(100);
  });

  it("مستويات الإيموجي بتتغير مع التقدم", () => {
    expect(buildWeeklyBadge(1).emoji).toBe("🌱");
    expect(buildWeeklyBadge(6).emoji).toBe("🔥");
    expect(buildWeeklyBadge(11).emoji).toBe("⚡");
  });

  it("أرقام غلط/سالبة ← صفر بأمان", () => {
    const badge = buildWeeklyBadge(-3);
    expect(badge.done).toBe(0);
    expect(badge.earned).toBe(false);
  });
});
