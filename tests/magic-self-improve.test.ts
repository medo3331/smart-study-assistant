import { describe, expect, it } from "vitest";

import {
  SELF_IMPROVE_MAX_NOTES,
  SELF_IMPROVE_NOTE_MAX,
  buildSelfImproveDirective,
  selfImproveStats,
} from "@/lib/magic/self-improve";

describe("selfImproveStats", () => {
  it("بيحسب الإجمالي ونسبة الرضا", () => {
    expect(selfImproveStats({ up: 8, down: 2, notes: [] })).toEqual({
      total: 10,
      up: 8,
      down: 2,
      satisfaction: 80,
    });
  });

  it("مفيش تقييمات ⇒ رضا 100 ومفيش directive", () => {
    expect(selfImproveStats({ up: 0, down: 0, notes: [] }).satisfaction).toBe(100);
    expect(buildSelfImproveDirective({ up: 0, down: 0, notes: [] })).toBe("");
  });

  it("القيم السالبة بتتعامل كصفر", () => {
    const s = selfImproveStats({ up: -3, down: 2, notes: [] });
    expect(s).toEqual({ total: 2, up: 0, down: 2, satisfaction: 0 });
  });
});

describe("buildSelfImproveDirective", () => {
  it("بيضمّن العدادات ونسبة الرضا", () => {
    const d = buildSelfImproveDirective({ up: 7, down: 3, notes: [] });
    expect(d).toContain("7 مفيد / 3 مش مفيد");
    expect(d).toContain("رضا 70%");
  });

  it("الرضا الواطي بيضيف سطر توجيه للتحديد", () => {
    const d = buildSelfImproveDirective({ up: 2, down: 8, notes: [] });
    expect(d).toContain("رضا الطالب واطي");
  });

  it("الرضا العالي مبيضيفش سطر اللوم", () => {
    const d = buildSelfImproveDirective({ up: 9, down: 1, notes: [] });
    expect(d).not.toContain("رضا الطالب واطي");
  });

  it("ملاحظات الطالب بتتنقل حرفيًا داخل الـ directive", () => {
    const d = buildSelfImproveDirective({ up: 1, down: 1, notes: ["الشرح كان طويل أوي"] });
    expect(d).toContain("• الشرح كان طويل أوي");
  });

  it("بيحدد أقصى عدد ملاحظات وطول الملاحظة", () => {
    const notes = Array.from({ length: 8 }, (_, i) => `ملاحظة رقم ${i}`);
    const d = buildSelfImproveDirective({ up: 0, down: 8, notes });
    const bullets = d.split("\n").filter((l) => l.trim().startsWith("•"));
    expect(bullets.length).toBe(SELF_IMPROVE_MAX_NOTES);

    const long = "ا".repeat(SELF_IMPROVE_NOTE_MAX + 50);
    const d2 = buildSelfImproveDirective({ up: 0, down: 1, notes: [long] });
    expect(d2).toContain("…");
    expect(d2.length).toBeLessThan(SELF_IMPROVE_NOTE_MAX + 400);
  });

  it("الملاحظات الفاضية/الفراغات بتتتجاهل", () => {
    const d = buildSelfImproveDirective({ up: 1, down: 1, notes: ["", "   "] });
    expect(d).not.toContain("•");
  });
});
