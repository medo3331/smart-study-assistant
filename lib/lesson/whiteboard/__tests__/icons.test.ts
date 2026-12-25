import { describe, it, expect } from "vitest";
import { ICON_PATHS, ICON_PRESETS, transformIconPath } from "../icons";

describe("icons — مكتبة أيقونات السبورة", () => {
  it("كل preset معرّف له path غير فاضي", () => {
    for (const name of ICON_PRESETS) {
      expect(ICON_PATHS[name].length).toBeGreaterThan(20);
    }
  });

  it("transformIconPath بيحوّل مربع الوحدة لمربع العنصر", () => {
    const d = transformIconPath("M0 0 L100 0 L50 100 Z", { x: 200, y: 100, w: 150, h: 150 });
    // الزاوية (0,0) ⇒ (200,100) — الوسط (50,50) ⇒ (275,175) — القاع (100) ⇒ y=250
    expect(d).toContain("M 200 100");
    expect(d).toContain("275");
    expect(d).toContain("250");
  });

  it("transformIconPath بيحافظ على أوامر الـ path", () => {
    const d = transformIconPath(ICON_PATHS.heart, { x: 100, y: 100, w: 140, h: 140 });
    expect(d).toMatch(/^[MLCQZ]/);
    expect(d).toContain("Z");
    // مفيش إحداثيات بره البورد (تسامح ±1 للتقريب)
    const numbers = d.match(/-?\d+(?:\.\d+)?/g) ?? [];
    for (const n of numbers) {
      const v = Number(n);
      expect(v).toBeGreaterThanOrEqual(99);
      expect(v).toBeLessThanOrEqual(241);
    }
  });
});
