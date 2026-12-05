import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { chooseAiMove } from "@/lib/games/chess/ai";
import { parseFen } from "@/lib/games/chess/fen";
import { makeMove, status } from "@/lib/games/chess/engine";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, ...p.split("/")), "utf8").replace(/\r\n/g, "\n");

describe("Phase 1 Chess Smoothness & Bug Fixes", () => {
  it("chooseAiMove يلاقي مات للأبيض لما اللاعب يختار الأسود", () => {
    // مات في نقلة للأبيض: a1a8#
    const state = parseFen("6k1/5ppp/8/8/8/8/8/R6K w - - 0 1");
    const move = chooseAiMove(state, 4, "default");
    expect(move).toBeTruthy();
    expect(move!.from).toBe(56); // a1
    expect(move!.to).toBe(0); // a8
    expect(status(makeMove(state, move!))).toBe("checkmate");
  });

  it("chooseAiMove يلاقي نقلة قانونية للأسود برضه", () => {
    const state = parseFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
    const move = chooseAiMove(state, 3, "aggressive");
    expect(move).toBeTruthy();
    expect(state.board[move!.from]?.c).toBe("b");
  });

  it("move/route.ts بيحفظ النقلة والحالة في chess_games قبل finish على كش مات/حصر", () => {
    const routeSrc = read("app/api/chess/move/route.ts");
    const updateIdx = routeSrc.indexOf('.from("chess_games")\n    .update(');
    const checkmateIdx = routeSrc.indexOf('if (nextStatus === "checkmate")');
    expect(updateIdx).toBeGreaterThan(-1);
    expect(checkmateIdx).toBeGreaterThan(updateIdx);
  });

  it("BoardView يمنع الزحلقة المكررة بعد السحب وفيه hover highlight", () => {
    const bv = read("app/games/chess/BoardView.tsx");
    expect(bv).toContain("skipSlideRef");
    expect(bv).toContain("dragHoverSq");
    expect(bv).toContain("suppressClickRef");
  });

  it("صفحتا اللعب والأونلاين فيهم PromotionModal واختيار اللون وWeb Worker", () => {
    const chessPage = read("app/games/chess/page.tsx");
    const onlinePage = read("app/games/chess/online/page.tsx");
    const aiClient = read("lib/games/chess/ai-client.ts");
    expect(chessPage).toContain("PromotionModal");
    expect(chessPage).toContain("computeAiMoveAsync");
    expect(chessPage).toContain("colorPref");
    expect(chessPage).toContain("HistorySnapshot");
    expect(onlinePage).toContain("PromotionModal");
    expect(aiClient).toContain("ai.worker.ts");
  });
});
