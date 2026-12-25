import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFen } from "@/lib/games/chess/fen";
import { PUZZLES, puzzleState, isSolutionStep, solutionText, validatePuzzle } from "@/lib/games/chess/puzzles";
import { reviewGame, analyzeOne, REVIEW_DEPTH, CLASS_LABEL, CLASS_EMOJI } from "@/lib/games/chess/review";
import { bestMove } from "@/lib/games/chess/ai";
import { initialGame, legalMoves, makeMove, status } from "@/lib/games/chess/engine";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("fen parser (Phase 5)", () => {
  it("يحلل FEN صحيح ويرجّع الوضع", () => {
    const s = parseFen("6k1/5ppp/8/8/8/8/8/R6K w - - 0 1");
    expect(s.turn).toBe("w");
    expect(s.board).toHaveLength(64);
    // a1 = index 56 → رخ أبيض، g8 = index 6 → ملك أسود
    expect(s.board[56]).toEqual({ t: "r", c: "w" });
    expect(s.board[6]).toEqual({ t: "k", c: "b" });
    expect(s.board[62]).toBeNull();
  });

  it("يحلل التبييت والتجاوز", () => {
    const s = parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(s.castling).toEqual({ wK: true, wQ: true, bK: true, bQ: true });
    const s2 = parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w Kq e3 0 1");
    expect(s2.castling.wK).toBe(true);
    expect(s2.castling.bQ).toBe(true);
    expect(s2.castling.wQ).toBe(false);
    expect(s2.ep).toBe((8 - 3) * 8 + 4); // e3
  });

  it("يرفض FEN بايظ برسالة واضحة", () => {
    expect(() => parseFen("nonsense")).toThrow();
    expect(() => parseFen("8/8/8/8/8/8/8 w - - 0 1")).toThrow(/٨ صفوف/);
    expect(() => parseFen("6k1/5ppp/8/8/8/8/8/R6K x - - 0 1")).toThrow(/الدور/);
    expect(() => parseFen("6k1/5ppp/8/8/8/8/8/R6Z w - - 0 1")).toThrow(/قطعة/);
  });
});

describe("بنك الألغاز (Phase 5)", () => {
  it("كل لغز: الحل كله قانوني وينتهي بكش مات — متحقق منه بالمحرك", () => {
    for (const p of PUZZLES) {
      const v = validatePuzzle(p);
      expect(v.ok, `${p.id}: ${v.error ?? ""}`).toBe(true);
    }
  });

  it("كل لغز له معرف ووصف وتلميح و mateIn صحيح", () => {
    for (const p of PUZZLES) {
      expect(p.id).toBeTruthy();
      expect(p.type).toBeTruthy();
      expect(p.hint).toBeTruthy();
      expect([1, 2]).toContain(p.mateIn);
      expect(p.solution.length).toBe(p.mateIn);
    }
  });

  it("isSolutionStep يقبل الحل ويرفض الغلط", () => {
    const p = PUZZLES[0]; // a1a8
    const s = puzzleState(p);
    const right = legalMoves(s).find((m) => m.from === 56 && m.to === 0);
    expect(right).toBeTruthy();
    expect(isSolutionStep(p, 0, right!)).toBe(true);
    // نقلة تانية قانونية (رخ لـ a2) مش حل
    const wrong = legalMoves(s).find((m) => m.from === 56 && m.to === 48);
    expect(wrong).toBeTruthy();
    expect(isSolutionStep(p, 0, wrong!)).toBe(false);
    // خطوة بره الحل
    expect(isSolutionStep(p, 1, right!)).toBe(false);
  });

  it("solutionText بصيغة e2 → e4", () => {
    const t = solutionText(PUZZLES[0]);
    expect(t).toContain("a8");
    expect(t).toContain("→");
  });
});

describe("Game Review — تحليل المباراة (Phase 5)", () => {
  it("bestMove موجود بعمق البحث المطلوب", () => {
    const bm = bestMove(initialGame(), 2);
    expect(bm).toBeTruthy();
    expect(bm!.move.from).toBeGreaterThanOrEqual(0);
  });

  it("يحلل مباراة قصيرة ويصنف النقلات", () => {
    // مباراة قصيرة مجبرة: 1. f3 e5 2. g4 Qh4# — مات الغبي
    const moves = [
      { from: 53, to: 45 }, // f2f3
      { from: 12, to: 28 }, // e7e5
      { from: 54, to: 38 }, // g2g4
      { from: 3, to: 39, promo: null }, // d8h4
    ];
    const r = reviewGame(moves, initialGame());
    expect(r.moves).toHaveLength(4);
    for (const m of r.moves) {
      expect(m.ply).toBeGreaterThan(0);
      expect(CLASS_LABEL[m.cls]).toBeTruthy();
      expect(CLASS_EMOJI[m.cls]).toBeTruthy();
      expect(m.san).toBeTruthy();
      expect(m.explanation.length).toBeGreaterThan(0);
      expect(m.loss).toBeGreaterThanOrEqual(0);
      if (m.cls === "best") expect(m.best).toBeTruthy();
    }
    // الدقة في المدى الصحيح
    expect(r.whiteAccuracy).toBeGreaterThanOrEqual(0);
    expect(r.whiteAccuracy).toBeLessThanOrEqual(100);
    expect(r.blackAccuracy).toBeGreaterThanOrEqual(0);
    expect(r.blackAccuracy).toBeLessThanOrEqual(100);
    // نقلات الأبيض (f3, g4) ضعيفة — الأسود (مات الغبي) أحسن
    expect(r.blackAccuracy).toBeGreaterThanOrEqual(r.whiteAccuracy);
    // أسوأ اللحظات من نقلات الأبيض الغلط
    if (r.worst.length > 0) {
      expect(r.worst.every((w) => w.cls === "blunder" || w.cls === "mistake")).toBe(true);
    }
  });

  it("analyzeOne يرجّع أحسن بديل لسهم المراجعة", () => {
    const s = initialGame();
    const m = { from: 52, to: 36 }; // e2e4
    const res = analyzeOne(s, m, 1);
    expect(res).toBeTruthy();
    expect(res!.review.side).toBe("w");
    expect(res!.review.best).toBeTruthy();
    const next = res!.next;
    expect(next.turn).toBe("b");
    expect(status(next)).toBe("playing");
  });

  it("نقلات تالفة بترجع null مش crash", () => {
    expect(analyzeOne(initialGame(), { from: 0, to: 40 }, 1)).toBeNull();
  });

  it("عمق المراجعة ثابت ومعلن", () => {
    expect(REVIEW_DEPTH).toBeGreaterThanOrEqual(2);
  });
});

describe("عقود الصفحات — Review + Puzzles (Phase 5)", () => {
  it("صفحة المراجعة بتقرأ sessionStorage بمفتاح magic-chess-review", () => {
    const src = read("app/games/chess/review/page.tsx");
    expect(src).toContain('"magic-chess-review"');
    expect(src).toContain("runAnalysis");
    expect(src).toContain("bestArrow");
  });

  it("صفحة الشطرنج الرئيسية بتحفظ النقلات للمراجعة وليه أزرار المراجعة والألغاز", () => {
    const src = read("app/games/chess/page.tsx");
    expect(src).toContain('sessionStorage.setItem("magic-chess-review"');
    expect(src).toContain("/games/chess/review");
    expect(src).toContain("/games/chess/puzzles");
    // عقود Phase 1-4 لسه سليمة
    expect(src).toContain('supabase.rpc("arcade_submit_score"');
    expect(src).toContain('p_game: "chess"');
    expect(src).toContain("↩️ تراجع");
    expect(src).toContain("ماجِك — مدربك");
    expect(src).toContain('say("كش على ملك الكومبيوتر!');
  });

  it("صفحة الأونلاين بتحفظ النقلات ولية زر مراجعة", () => {
    const src = read("app/games/chess/online/page.tsx");
    expect(src).toContain('sessionStorage.setItem("magic-chess-review"');
    expect(src).toContain("/games/chess/review");
  });

  it("صفحة الألغاز فيها Puzzle Rating ولغز اليوم", () => {
    const src = read("app/games/chess/puzzles/page.tsx");
    expect(src).toContain("Puzzle Rating");
    expect(src).toContain("لغز اليوم");
    expect(src).toContain("isSolutionStep");
  });

  it("صفحة مبارياتي فيها زر المراجعة", () => {
    const src = read("app/games/chess/history/page.tsx");
    expect(src).toContain("/games/chess/review");
  });

  it("BoardView لسه فيه السهم الأزرق ومربعات الإبراز الثابتة", () => {
    const src = read("app/games/chess/BoardView.tsx");
    expect(src).toContain("bestArrow");
    expect(src).toContain("#2563eb"); // السهم الأزرق لأحسن نقلة
    expect(src).toContain("aspect-square"); // مربعات مربعة متجاوبة
    expect(src).toContain("ring-[#a04b38]/70"); // حلقة الأكل (نمط chess.com)
    expect(src).toContain("!bg-[#f2e394]");
  });
});
