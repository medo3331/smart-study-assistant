/**
 * 🧱 Magic Blocks — منطق اللعبة (lib/games/blocks) + عقد الصفحة:
 *   - canPlace: الحدود والتصادم.
 *   - placeAndClear: تفجير صفوف وأعمدة مكتملة + حساب النقاط (خلية ١ + سطر ١٠×س²).
 *   - anyMove/anyPlacement: شرط Game Over الدقيق.
 *   - الصفحة بتسجل عبر arcade_submit_score('blocks') مرة واحدة.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  N, emptyGrid, canPlace, anyMove, placeAndClear, randomShape,
  type Cell, type PieceShape,
} from "@/lib/games/blocks";

const root = join(__dirname, "..");
const page = readFileSync(join(root, "app", "games", "blocks", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

const dot: PieceShape = { cells: [[0, 0]], w: 1, h: 1, color: 0 };
const line3: PieceShape = { cells: [[0, 0], [0, 1], [0, 2]], w: 3, h: 1, color: 1 };

describe("Magic Blocks — المنطق", () => {
  it("canPlace: داخل الحدود وعلى خلايا فاضية فقط", () => {
    const g = emptyGrid();
    expect(canPlace(g, line3, 0, 0)).toBe(true);
    expect(canPlace(g, line3, 0, N - 1)).toBe(false); // بتطلع بره
    expect(canPlace(g, line3, N, 0)).toBe(false);
    g[0][1] = { color: 2 };
    expect(canPlace(g, line3, 0, 0)).toBe(false); // تصادم
  });

  it("placeAndClear: صف كامل بيتفجر والنقاط 10×س² + خلايا القطعة", () => {
    const g = emptyGrid();
    // عمّر الصف الأول ما عدا آخر ٣ خلايا
    for (let c = 0; c < N - 3; c++) g[0][c] = { color: 3 };
    const { grid: next, clearedRows, clearedLines, gained } = placeAndClear(g, line3, 0, N - 3);
    expect(clearedRows).toEqual([0]);
    expect(clearedLines).toBe(1);
    expect(gained).toBe(3 + 10); // خلايا القطعة + سطر واحد (10×1²)
    expect(next[0].every((c) => c === null)).toBe(true);
  });

  it("صف وعمود في نفس الوقت = تفجير مزدوج (10×2²)", () => {
    const g = emptyGrid();
    for (let c = 1; c < N; c++) g[0][c] = { color: 0 }; // الصف الأول ناقص [0][0]
    for (let r = 1; r < N; r++) g[r][0] = { color: 0 }; // العمود الأول ناقص [0][0]
    // قطعة نقطة في الزاوية بتكمّل الاتنين
    const { clearedLines, gained } = placeAndClear(g, dot, 0, 0);
    expect(clearedLines).toBe(2);
    expect(gained).toBe(1 + 10 * 4);
  });

  it("Game Over: مفيش مكان لأي قطعة من الصينية", () => {
    const g = emptyGrid();
    // عمّر كل الصفوف ما عدا خلية واحدة في النص — قطعة ٣×٣ ملقاش مكان
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if ((r === 4 || r === 5) && (c === 4 || c === 5)) continue;
        g[r][c] = { color: 1 };
      }
    }
    const bigSquare: PieceShape = { cells: [[0, 0], [0, 1], [1, 0], [1, 1]], w: 2, h: 2, color: 0 };
    expect(anyMove(g, [bigSquare, null, null])).toBe(true); // الفجوة 2×2 بتشيله بالظبط
    expect(anyMove(g, [line3, null, null])).toBe(false); // الخط ٣ مبيتلاشش في فجوة 2×2
    expect(anyMove(g, [dot, null, null])).toBe(true); // النقطة بتندخل
  });

  it("randomShape: أشكال سليمة داخل حدود 5×5 وألوان صحيحة", () => {
    for (let i = 0; i < 50; i++) {
      const s = randomShape();
      expect(s.w).toBeLessThanOrEqual(5);
      expect(s.h).toBeLessThanOrEqual(5);
      expect(s.cells.length).toBeGreaterThan(0);
      expect(s.color).toBeGreaterThanOrEqual(0);
      expect(s.color).toBeLessThan(7);
    }
  });
});

describe("Magic Blocks — عقد الصفحة", () => {
  it("بتسجل عبر arcade_submit_score('blocks') مرة واحدة + أفضل نتيجة محلية", () => {
    expect(page).toContain('p_game: "blocks"');
    expect(page).toContain("submitted");
    expect(page).toContain("p_won: false");
    expect(page).toContain('magic-blocks-best');
  });

  it("سحب باللمس (Pointer Events) + Ghost للصلاحية + شاشة Game Over", () => {
    expect(page).toContain("onPointerDown");
    expect(page).toContain("onPointerMove");
    expect(page).toContain("touchAction");
    expect(page).toContain("Game Over".length ? "خلصت الجولة" : "");
    expect(page).toContain("anyMove");
  });
});
