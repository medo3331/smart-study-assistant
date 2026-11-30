/**
 * قطع الشطرنج SVG + التسمية العربية — static:
 *   - PieceSvg: قطع Vector حقيقية (بنمط chess.com/lichess) بدل Unicode —
 *     حادة على أي شاشة وألوانها بتتبع الطقم عبر pieceColorsFor.
 *   - BoardView: القطع SVG + مؤشرات النقلات نقط/حلقات (مش أسهم خضرا)
 *     + سهم آخر نقلة والأفضل نقلة بيفضلوا أسهم.
 *   - التسمية: «الحصان» مش «الفرس» في كل واجهات اللعب والمراجعة والألغاز.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { pieceColorsFor, glyphFor, type PieceSet } from "@/lib/games/chess/boards";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, ...p.split("/")), "utf8").replace(/\r\n/g, "\n");

const pieceSvg = read("app/games/chess/PieceSvg.tsx");
const boardView = read("app/games/chess/BoardView.tsx");
const chessPage = read("app/games/chess/page.tsx");
const review = read("lib/games/chess/review.ts");
const puzzles = read("lib/games/chess/puzzles.ts");

describe("PieceSvg — قطع SVG حقيقية", () => {
  it("مكوّن SVG بمسارات للقطع الستة على شبكة 45×45", () => {
    expect(pieceSvg).toContain('viewBox="0 0 45 45"');
    for (const t of ["k", "q", "r", "b", "n", "p"]) {
      expect(pieceSvg).toMatch(new RegExp(`${t}: \\(s`));
    }
  });

  it("pieceColorsFor بألوان لكل طقم — والنيون بيتوهج", () => {
    const sets: PieceSet[] = ["classic", "minimal", "neon", "pharaoh"];
    for (const set of sets) {
      const w = pieceColorsFor(set, "w");
      const b = pieceColorsFor(set, "b");
      expect(w.fill.length).toBeGreaterThan(0);
      expect(b.fill.length).toBeGreaterThan(0);
      expect(w.fill).not.toBe(b.fill);
    }
    expect(pieceColorsFor("neon", "w").glow).toBeTruthy();
    expect(pieceColorsFor("pharaoh", "b").glow).toBeTruthy();
  });

  it("BoardView بيرسم PieceSvg — مش رموز Unicode تاني", () => {
    expect(boardView).toContain("PieceSvg");
    expect(boardView).not.toContain("glyphFor(");
    expect(boardView).not.toContain("pieceStyleFor(");
  });

  it("glyphFor/pieceStyleFor لسه موجودين — عقد الاختبارات القديمة (boards)", () => {
    // boards.ts لسه بيصدّرهم (متوافقين مع الاختبارات السابقة)
    expect(glyphFor("classic", { t: "k", c: "w" })).toBeTruthy();
  });
});

describe("مؤشرات النقلات بنمط chess.com", () => {
  it("نقطة للمربع الفاضي + حلقة للأكل — والأسهم لآخر نقلة/أفضل نقلة بس", () => {
    // نقطة النقلة الفاضية
    expect(boardView).toContain("rounded-full bg-[#3f6212]/45");
    // حلقة الأكل
    expect(boardView).toContain("ring-[#a04b38]/70");
    // سهم آخر نقلة (أصفر) وسهم أفضل نقلة (أزرق) — في الـ SVG overlay
    expect(boardView).toContain('"#eab308"');
    expect(boardView).toContain('"#2563eb"');
    // مفيش أسهم خضرا للنقلات الممكنة تاني
    expect(boardView).not.toContain('"#4d7c0f"');
  });
});

describe("التسمية: الحصان مش الفرس", () => {
  it("صفحة الشطرنج + المراجعة + الألغاز كلها «حصان»", () => {
    expect(chessPage).toContain('n: "حصان"');
    expect(review).toContain('n: "حصان"');
    expect(chessPage).not.toContain("فرس");
    expect(review).not.toContain("فرس");
    expect(puzzles).not.toContain("الفرس");
  });
});
