import { describe, expect, it } from "vitest";

import {
  cardKey,
  dueCardKeys,
  dueCount,
  isDue,
  readSrsState,
  reviewCard,
  SRS_BOXES,
  SRS_INTERVAL_DAYS,
} from "@/lib/lesson/srs";

const NOW = new Date("2026-11-16T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();

describe("cardKey", () => {
  it("ثابت عبر الاختلافات الطفيفة (تطبيع عربي)", () => {
    expect(cardKey("ما هو النظام؟")).toBe(cardKey("ما هو النظام"));
    expect(cardKey("ما هو النظام؟")).toBe(cardKey("  ما  هو  النظام  "));
  });
});

describe("readSrsState", () => {
  it("أي شكل تالف ⇒ حالة فاضية", () => {
    expect(readSrsState(null)).toEqual({ cards: {}, updatedAt: null });
    expect(readSrsState({ cards: "مش object" })).toEqual({ cards: {}, updatedAt: null });
    expect(readSrsState({ cards: { bad: { box: 9, due: "x" } } }).cards).toEqual({});
  });

  it("بيقرا حالة سليمة", () => {
    const state = readSrsState({
      cards: { k1: { box: 3, due: "2026-11-20T00:00:00.000Z", lastAt: NOW_ISO, lastResult: "known" } },
      updatedAt: NOW_ISO,
    });
    expect(state.cards.k1.box).toBe(3);
    expect(state.updatedAt).toBe(NOW_ISO);
  });
});

describe("reviewCard (Leitner)", () => {
  it("كارت جديد + عرفتها ⇒ صندوق ١ و due غدًا", () => {
    const next = reviewCard({ cards: {}, updatedAt: null }, "k1", true, NOW_ISO);
    const entry = next.cards.k1;
    expect(entry.box).toBe(1);
    expect(entry.lastResult).toBe("known");
    const days = (new Date(entry.due).getTime() - NOW.getTime()) / (24 * 60 * 60 * 1000);
    expect(days).toBeCloseTo(SRS_INTERVAL_DAYS[0], 5);
  });

  it("عرفتها تاني ⇒ صندوق أعلى و due أبعد", () => {
    const first = reviewCard({ cards: {}, updatedAt: null }, "k1", true, NOW_ISO);
    const second = reviewCard(first, "k1", true, "2026-11-17T10:00:00.000Z");
    expect(second.cards.k1.box).toBe(2);
    const days = (new Date(second.cards.k1.due).getTime() - new Date("2026-11-17T10:00:00.000Z").getTime()) / (24 * 60 * 60 * 1000);
    expect(days).toBeCloseTo(SRS_INTERVAL_DAYS[1], 5);
  });

  it("معرفتهاش ⇒ رجوع لصندوق ١", () => {
    let state = { cards: {}, updatedAt: null } as ReturnType<typeof readSrsState>;
    for (let i = 0; i < SRS_BOXES; i++) state = reviewCard(state, "k1", true, NOW_ISO);
    expect(state.cards.k1.box).toBe(SRS_BOXES);
    const failed = reviewCard(state, "k1", false, "2026-11-20T10:00:00.000Z");
    expect(failed.cards.k1.box).toBe(1);
    expect(failed.cards.k1.lastResult).toBe("unknown");
  });

  it("الصندوق الأقصى بيقف عند ٥", () => {
    let state = { cards: {}, updatedAt: null } as ReturnType<typeof readSrsState>;
    for (let i = 0; i < 10; i++) state = reviewCard(state, "k1", true, NOW_ISO);
    expect(state.cards.k1.box).toBe(SRS_BOXES);
  });
});

describe("dueCardKeys / dueCount", () => {
  const entries = (pairs: [string, string][]) =>
    Object.fromEntries(pairs.map(([k, due]) => [k, { box: 1, due, lastAt: NOW_ISO, lastResult: "known" as const }]));

  it("الكارت الجديد (مفيش حالة) مستحق — والمستحق الأقدم الأول", () => {
    const state = {
      cards: entries([
        ["a", "2026-11-10T00:00:00.000Z"],
        ["b", "2026-11-14T00:00:00.000Z"],
        ["c", "2026-12-01T00:00:00.000Z"], // مش مستحق
      ]),
      updatedAt: NOW_ISO,
    };
    const due = dueCardKeys(["c", "b", "a", "d"], state, NOW);
    expect(due).toEqual(["a", "b", "d"]); // المستحق الأقدم الأول، الجديد بعده، c مش مستحق
    expect(dueCount(["c", "b", "a", "d"], state, NOW)).toBe(3);
  });

  it("isDue بتاريخ تالف ⇒ مستحق (مش بيتضيع)", () => {
    expect(isDue({ box: 1, due: "مش-تاريخ", lastAt: "", lastResult: "unknown" }, NOW)).toBe(true);
  });
});
