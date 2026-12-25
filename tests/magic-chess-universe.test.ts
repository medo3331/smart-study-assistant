import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { analyzeOne, CLASS_LABEL, CLASS_EMOJI } from "@/lib/games/chess/review";
import { parseFen } from "@/lib/games/chess/fen";
import {
  BOARD_THEMES, PIECE_SETS, CHESS_SHOP, boardThemeById, pieceStyleFor, glyphFor,
  type PieceSet,
} from "@/lib/games/chess/boards";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

describe("🤯 النقلة الأسطورية — Brilliant (Phase 6)", () => {
  it("التصنيف والرمز مسجلين", () => {
    expect(CLASS_LABEL.brilliant).toBe("نقلة أسطورية");
    expect(CLASS_EMOJI.brilliant).toBe("🤯");
  });

  it("تضحية الملكة في لغز qd8-sac-mate2 بتتصنف أسطورية", () => {
    // r1b2k1r/ppp1bppp/8/1B1Q4/5q2/2P5/PPP2PPP/R3R1K1 w - - 0 1 — Qd5-d8+ تضحية بالملكة (برد إجباري وبعدين مات)
    const s = parseFen("r1b2k1r/ppp1bppp/8/1B1Q4/5q2/2P5/PPP2PPP/R3R1K1 w - - 0 1");
    const res = analyzeOne(s, { from: 27, to: 3 }, 1); // d5 → d8
    expect(res).toBeTruthy();
    expect(res!.review.cls).toBe("brilliant");
    expect(res!.review.explanation).toContain("أسطورية");
  });

  it("نقلة تطوير عادية (e2e4) مش أسطورية", () => {
    const res = analyzeOne(parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), { from: 52, to: 36 }, 1);
    expect(res).toBeTruthy();
    expect(res!.review.cls).not.toBe("brilliant");
  });

  it("نقلة بياخد بيدق مجاني (أكل بلا تضحية) مش أسطورية", () => {
    // أبيض بياخد بيدق معروض — مفيش تضحية
    const s = parseFen("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1");
    const res = analyzeOne(s, { from: 36, to: 27 }, 1); // e4xd5
    expect(res).toBeTruthy();
    expect(res!.review.cls).not.toBe("brilliant");
  });
});

describe("🛍️ متجر الشطرنج — الرقع والأطقم premium (Phase 6)", () => {
  it("رقعتين premium جديدتين: ذهبية + فضاء", () => {
    const golden = boardThemeById("golden");
    expect(golden.premium).toBe(true);
    const space = boardThemeById("space");
    expect(space.premium).toBe(true);
    // المجانية زي ما هي
    expect(boardThemeById("wooden").premium).toBeUndefined();
    expect(boardThemeById("egyptian").premium).toBeUndefined();
    expect(BOARD_THEMES).toHaveLength(10);
  });

  it("طقم الفرعون موجود بألوان ذهب × لازورد", () => {
    expect(PIECE_SETS.find((s) => s.id === "pharaoh")?.premium).toBe(true);
    const w = pieceStyleFor("pharaoh" as PieceSet, "w");
    const b = pieceStyleFor("pharaoh" as PieceSet, "b");
    expect(w.color).toBe("#f0cf6e"); // ذهب
    expect(b.color).toBe("#1e3a5f"); // لازورد
    expect(glyphFor("pharaoh", { t: "k", c: "w" })).toBeTruthy();
  });

  it("كتالوج CHESS_SHOP متطابق مع منتجات db/128", () => {
    expect(CHESS_SHOP.map((i) => i.productId).sort()).toEqual([
      "chess.board.golden", "chess.board.space", "chess.set.pharaoh",
    ]);
    for (const item of CHESS_SHOP) {
      expect(item.price).toBeGreaterThan(0);
      if (item.kind === "board") expect(boardThemeById(item.targetId).premium).toBe(true);
      else expect(PIECE_SETS.find((s) => s.id === item.targetId)?.premium).toBe(true);
    }
  });
});

describe("عقود db/128 والواجهات (Phase 6)", () => {
  it("db/128 فيه العناصر السبعة + entitlements + collection chess-shop", () => {
    const sql = read("db/128-chess-universe.sql");
    for (const id of ["chess.board.golden", "chess.board.space", "chess.set.pharaoh",
      "title.chess-squares", "title.chess-mate-machine", "title.chess-blunder-king", "title.chess-grandmaster"]) {
      expect(sql).toContain(`'${id}'`);
    }
    expect(sql).toContain("on conflict (id) do update");
    // البلوكات داخل معاملة واحدة
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("COMMIT;");
  });

  it("صفحة الشطرنج فيها متجر الشطرنج بالشراء عبر purchase_item", () => {
    const src = read("app/games/chess/page.tsx");
    expect(src).toContain("متجر الشطرنج");
    expect(src).toContain('rpc("purchase_item"');
    expect(src).toContain("coin_inventory");
    expect(src).toContain("rpc(\"coin_balance\")");
    // القفل: التحديد على عنصر غير مملوك مرفوض
    expect(src).toContain("اشتريها بالـ Coins الأول");
  });

  it("صفحة المراجعة فيها ستايل النقلة الأسطورية", () => {
    const src = read("app/games/chess/review/page.tsx");
    expect(src).toContain("brilliant");
    expect(src).toContain("bg-fuchsia-500/15 text-fuchsia-600");
    expect(src).toContain("أسطورية");
  });
});
