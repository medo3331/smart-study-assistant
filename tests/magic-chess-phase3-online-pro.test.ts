import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { initialGame, legalMoves, makeMove } from "@/lib/games/chess/engine";
import { deriveGameTimeline, premoveTargets } from "@/lib/games/chess/online";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, ...p.split("/")), "utf8").replace(/\r\n/g, "\n");

describe("Phase 3 — Premove & Online Timeline", () => {
  it("premoveTargets يولّد مربعات التحضير للقطع (البيدق + الحصان + الرخ + الملك)", () => {
    const g = initialGame();
    // بيدق e2 (index 52): e3 (44), e4 (36), d3 (43), f3 (45)
    const pawnTargets = premoveTargets(g.board, 52);
    expect([...pawnTargets].sort((a, b) => a - b)).toEqual([36, 43, 44, 45]);

    // رخ a1 (index 56): يمتد على عمود a وصف 1 بغض النظر عن العوائق أثناء التحضير
    const rookTargets = premoveTargets(g.board, 56);
    expect(rookTargets.has(0)).toBe(true); // a8
    expect(rookTargets.has(63)).toBe(true); // h1
    expect(rookTargets.has(45)).toBe(false); // f3 مش على عمود/صف الرخ

    // ملك e1 (index 60): يسمح بالتبييت c1 (58) و g1 (62)
    const kingTargets = premoveTargets(g.board, 60);
    expect(kingTargets.has(62)).toBe(true);
    expect(kingTargets.has(58)).toBe(true);
  });

  it("deriveGameTimeline يحسب سجل SAN والأسرى وميزان المادة بدقة", () => {
    // 1. e4 d5 2. exd5 Qxd5
    let g = initialGame();
    const raw: { from: number; to: number }[] = [];
    const play = (from: number, to: number) => {
      const m = legalMoves(g).find((x) => x.from === from && x.to === to)!;
      raw.push({ from: m.from, to: m.to });
      g = makeMove(g, m);
    };
    play(52, 36); // e4
    play(11, 27); // d5
    play(36, 27); // exd5
    play(3, 27);  // Qxd5

    const tl = deriveGameTimeline(raw);
    expect(tl.sanList).toEqual(["e4", "d5", "exd5", "Qxd5"]);
    expect(tl.capturedByWhite).toEqual(["p"]);
    expect(tl.capturedByBlack).toEqual(["p"]);
    expect(tl.materialDiffWhite).toBe(0);
  });

  it("مسارات السيرفر (action + meta) وواجهة الأونلاين + BoardView متكاملين", () => {
    const actionRoute = read("app/api/chess/action/route.ts");
    const metaRoute = read("app/api/chess/meta/route.ts");
    const onlinePage = read("app/games/chess/online/page.tsx");
    const boardView = read("app/games/chess/BoardView.tsx");

    expect(actionRoute).toContain("accept_draw");
    expect(actionRoute).toContain("abort");
    expect(actionRoute).toContain('rpc("chess_finish_game"');
    expect(metaRoute).toContain("chess_ratings");
    expect(onlinePage).toContain("chess-game:");
    expect(onlinePage).toContain("premoveTargets");
    expect(onlinePage).toContain("deriveGameTimeline");
    expect(onlinePage).toContain("confirmResign");
    expect(onlinePage).toContain("offerDraw");
    expect(onlinePage).toContain("abortGame");
    expect(boardView).toContain("premove");
  });
});
