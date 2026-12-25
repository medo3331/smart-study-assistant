import { describe, it, expect } from "vitest";
import {
  detectDraw, hasInsufficientMaterial, initialGame, isFiftyMoveRule,
  isThreefoldRepetition, legalMoves, makeMove, positionKey, replayMoves,
  type GameState, type Move,
} from "@/lib/games/chess/engine";
import { parseFen } from "@/lib/games/chess/fen";
import { toSan } from "@/lib/games/chess/san";

function findMove(state: GameState, fromStr: string, toStr: string, promo?: Move["promo"]): Move {
  const sq = (s: string) => (8 - Number(s[1])) * 8 + (s.charCodeAt(0) - 97);
  const m = legalMoves(state).find(
    (x) => x.from === sq(fromStr) && x.to === sq(toStr) && (!promo || x.promo === promo),
  );
  if (!m) throw new Error(`Illegal move ${fromStr}->${toStr}`);
  return m;
}

describe("Phase 2 — قواعد التعادل الرسمية", () => {
  it("عدم كفاية القطع: K vs K, K+B vs K, K+N vs K, وفيلين على نفس اللون", () => {
    expect(hasInsufficientMaterial(parseFen("4k3/8/8/8/8/8/8/4K3 w - - 0 1"))).toBe(true);
    expect(hasInsufficientMaterial(parseFen("4k3/8/8/8/8/8/4B3/4K3 w - - 0 1"))).toBe(true);
    expect(hasInsufficientMaterial(parseFen("4k3/8/8/8/8/8/4N3/4K3 w - - 0 1"))).toBe(true);
    // فيلان على نفس لون المربع (c1 مربع غامق، f8 مربع غامق)
    expect(hasInsufficientMaterial(parseFen("4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1"))).toBe(true);
    // فيلان على ألوان مختلفة (c1 غامق، c8 فاتح) → ممكن مات بالتعاون
    expect(hasInsufficientMaterial(parseFen("2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1"))).toBe(false);
    // وجود رخ أو بيدق → كافي
    expect(hasInsufficientMaterial(parseFen("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1"))).toBe(false);
    expect(hasInsufficientMaterial(parseFen("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"))).toBe(false);
  });

  it("قاعدة ٥٠ نقلة: العداد بيزيد في النقلات الهادئة ويتصفّر بالبيدق أو الأكل", () => {
    let g = parseFen("4k3/8/8/8/8/8/4P3/R3K3 w - - 0 1");
    g = { ...g, halfmove: 99 };
    expect(isFiftyMoveRule(g)).toBe(false);
    // نقلة رخ هادئة → توصل 100
    const rMove = findMove(g, "a1", "a2");
    const g100 = makeMove(g, rMove);
    expect(g100.halfmove).toBe(100);
    expect(isFiftyMoveRule(g100)).toBe(true);
    expect(detectDraw(g100)).toBe("fifty_move");
    // نقلة بيدق تصفر العداد
    const pMove = findMove(g, "e2", "e4");
    const gReset = makeMove(g, pMove);
    expect(gReset.halfmove).toBe(0);
    expect(isFiftyMoveRule(gReset)).toBe(false);
  });

  it("التكرار الثلاثي: يتكشف عند تكرار نفس الموقف ٣ مرات", () => {
    const seq: [string, string][] = [
      ["g1", "f3"], ["g8", "f6"],
      ["f3", "g1"], ["f6", "g8"], // تكرار #2 للبداية
      ["g1", "f3"], ["g8", "f6"],
      ["f3", "g1"], ["f6", "g8"], // تكرار #3 للبداية
    ];
    let g = initialGame();
    const raw: { from: number; to: number }[] = [];
    for (const [f, t] of seq) {
      const m = findMove(g, f, t);
      raw.push({ from: m.from, to: m.to });
      g = makeMove(g, m);
    }
    const replayed = replayMoves(raw);
    expect(isThreefoldRepetition(replayed.keys)).toBe(true);
    expect(detectDraw(replayed.state, replayed.keys)).toBe("threefold");
    expect(positionKey(initialGame())).toBe(positionKey(replayed.state));
  });
});

describe("Phase 2 — تدوين SAN القياسي", () => {
  it("يدوّن نقلات البيدق والحصان والتبييت والأكل والترقية والكش والمات", () => {
    let g = initialGame();
    const m1 = findMove(g, "e2", "e4");
    expect(toSan(g, m1)).toBe("e4");
    g = makeMove(g, m1);

    const m2 = findMove(g, "e7", "e5");
    expect(toSan(g, m2)).toBe("e5");
    g = makeMove(g, m2);

    const m3 = findMove(g, "g1", "f3");
    expect(toSan(g, m3)).toBe("Nf3");

    // تبييت قصير وطويل
    const castleState = parseFen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    expect(toSan(castleState, findMove(castleState, "e1", "g1"))).toBe("O-O");
    expect(toSan(castleState, findMove(castleState, "e1", "c1"))).toBe("O-O-O");

    // ترقية مع كش
    const promoState = parseFen("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
    expect(toSan(promoState, findMove(promoState, "a7", "a8", "q"))).toBe("a8=Q+");

    // مات المجنون
    let fools = initialGame();
    fools = makeMove(fools, findMove(fools, "f2", "f3"));
    fools = makeMove(fools, findMove(fools, "e7", "e5"));
    fools = makeMove(fools, findMove(fools, "g2", "g4"));
    expect(toSan(fools, findMove(fools, "d8", "h4"))).toBe("Qh4#");
  });

  it("يزيل اللبس عند إمكانية وصول قطعتين لنفس المربع (Nbd2 / R1a3)", () => {
    const knights = parseFen("4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1");
    expect(toSan(knights, findMove(knights, "b1", "d2"))).toBe("Nbd2");
    expect(toSan(knights, findMove(knights, "f1", "d2"))).toBe("Nfd2");

    const rooks = parseFen("4k3/8/8/R7/8/8/8/R3K3 w - - 0 1");
    expect(toSan(rooks, findMove(rooks, "a1", "a3"))).toBe("R1a3");
  });
});
