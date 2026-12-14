import { describe, expect, it } from "vitest";
import {
  buildGameLevels,
  bossMagicLine,
  bossState,
  journeyBadges,
  journeyXp,
  starsForScore,
  streakFromDates,
  type GameLevelInput,
} from "../journey-game";

const lvl = (over: Partial<GameLevelInput>): GameLevelInput => ({
  lectureId: "l",
  dayId: "d",
  title: "Lecture",
  bestPct: null,
  xpEarned: null,
  ...over,
});

describe("starsForScore", () => {
  it("نجوم 3 عند الإتقان (≥90)", () => {
    expect(starsForScore(100)).toBe(3);
    expect(starsForScore(90)).toBe(3);
  });
  it("نجوم 2 عند ≥80 ونجمة عند النجاح فقط", () => {
    expect(starsForScore(80)).toBe(2);
    expect(starsForScore(89)).toBe(2);
    expect(starsForScore(60)).toBe(1);
    expect(starsForScore(75)).toBe(1);
  });
  it("صفر نجوم تحت حد النجاح", () => {
    expect(starsForScore(59)).toBe(0);
    expect(starsForScore(0)).toBe(0);
  });
});

describe("buildGameLevels — القفل المتسلسل الصادق", () => {
  it("المكتمل يظهر بتمه ونجومه، أول غير مكتمل هو الحالي، والباقي مقفول", () => {
    const levels = buildGameLevels([
      lvl({ lectureId: "a", bestPct: 80, xpEarned: 150 }),
      lvl({ lectureId: "b", bestPct: null }),
      lvl({ lectureId: "c", bestPct: 50 }), // فشل سابق — لسه مش مكتملة
      lvl({ lectureId: "d", bestPct: 95 }),
    ]);
    // النجاح صادق مهما كان الترتيب: محاضرة اخترقها الطالب قبل ما يوصل ليها تفضل مكتملة.
    expect(levels.map((l) => l.status)).toEqual(["done", "current", "locked", "done"]);
    expect(levels[0].stars).toBe(2);
    expect(levels[1].stars).toBe(0);
    expect(levels.map((l) => l.number)).toEqual([1, 2, 3, 4]);
  });

  it("كلها مكتملة — مفيش current ولا locked", () => {
    const levels = buildGameLevels([lvl({ bestPct: 70 }), lvl({ bestPct: 100 })]);
    expect(levels.every((l) => l.status === "done")).toBe(true);
    expect(levels[1].stars).toBe(3);
  });

  it("مافيش أي مكتمل — الأول بس هو الحالي والمقفول بعده", () => {
    const levels = buildGameLevels([lvl({}), lvl({}), lvl({})]);
    expect(levels.map((l) => l.status)).toEqual(["current", "locked", "locked"]);
  });

  it("محاضرة بلا يوم درس (متفتحتش) بتفتح أول ما يوصل دورها", () => {
    const levels = buildGameLevels([lvl({ lectureId: "a", bestPct: 90 }), lvl({ lectureId: "b", dayId: null })]);
    expect(levels[1].status).toBe("current");
    expect(levels[1].dayId).toBeNull();
  });

  it("إتمام مسجّل في الخطة بلا درجة محفوظة بيتحسب تمه من غير اختراع نجوم", () => {
    const levels = buildGameLevels([lvl({ lectureId: "a", bestPct: null, doneByPlan: true }), lvl({})]);
    expect(levels[0].status).toBe("done");
    expect(levels[0].stars).toBe(0);
    expect(levels[1].status).toBe("current");
  });
});

describe("journeyXp — من القيم الفعلية فقط", () => {
  it("يجمع الـ XP الحقيقي ويتجاهل null", () => {
    expect(journeyXp([{ xpEarned: 150 }, { xpEarned: null }, { xpEarned: 120 }])).toBe(270);
    expect(journeyXp([])).toBe(0);
  });
});

describe("journeyBadges", () => {
  it("بيتفتحوا تدريجيًا مع التقدم الحقيقي", () => {
    const earned = (done: number, total: number, boss: boolean) =>
      journeyBadges(done, total, boss)
        .filter((b) => b.earned)
        .map((b) => b.key);
    expect(earned(0, 8, false)).toEqual([]);
    expect(earned(1, 8, false)).toEqual(["first"]);
    expect(earned(3, 8, false)).toEqual(["first", "streak3"]);
    expect(earned(4, 8, false)).toEqual(["first", "streak3", "half"]);
    expect(earned(8, 8, true)).toEqual(["first", "streak3", "half", "clear", "boss"]);
  });
  it("رحلة فاضية — مفيش شارات", () => {
    expect(journeyBadges(0, 0, false).every((b) => !b.earned)).toBe(true);
  });
});

describe("streakFromDates", () => {
  it("يعدّ السلسلة المتتالية لحد النهاردة", () => {
    expect(streakFromDates(["2026-12-14", "2026-12-13", "2026-12-12"], "2026-12-14")).toBe(3);
  });
  it("النهاردة لسه فيه نشاط — السلسلة بتتعادل على امبارح ومش بتنقص", () => {
    expect(streakFromDates(["2026-12-13", "2026-12-12"], "2026-12-14")).toBe(2);
  });
  it("يوم فاضي بين يومين بيكسر السلسلة", () => {
    expect(streakFromDates(["2026-12-14", "2026-12-12"], "2026-12-14")).toBe(1);
  });
  it("مفيش أي نشاط — صفر", () => {
    expect(streakFromDates([], "2026-12-14")).toBe(0);
  });
});

describe("bossState / bossMagicLine", () => {
  it("مقفول قبل إكمال كل المستويات حتى لو المحاكاة متعملتش", () => {
    expect(bossState(false, false)).toBe("locked");
  });
  it("بيفتح لما كل المستويات تخلص", () => {
    expect(bossState(true, false)).toBe("unlocked");
  });
  it("المحاكاة المنجزة تهزم البوس أولاً بأول", () => {
    expect(bossState(false, true)).toBe("defeated");
    expect(bossState(true, true)).toBe("defeated");
  });
  it("ماجيك ليه سطر مختلف لكل حالة", () => {
    const lines = new Set([bossMagicLine("locked"), bossMagicLine("unlocked"), bossMagicLine("defeated")]);
    expect(lines.size).toBe(3);
  });
});
