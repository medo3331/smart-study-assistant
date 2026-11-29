/**
 * Magic Chess — محلل FEN.
 *
 * الألغاز والمواقف بتتخزن بصيغة FEN القياسية — وده المحلل اللي بيحولها
 * لنفس `GameState` بتاع محركنا (engine.ts).
 *
 * pure — بدون أي React.
 */
import type { Castling, Color, GameState, Piece, PieceType } from "./engine";

const CHAR_PIECE: Record<string, Piece> = {
  P: { t: "p", c: "w" }, N: { t: "n", c: "w" }, B: { t: "b", c: "w" },
  R: { t: "r", c: "w" }, Q: { t: "q", c: "w" }, K: { t: "k", c: "w" },
  p: { t: "p", c: "b" }, n: { t: "n", c: "b" }, b: { t: "b", c: "b" },
  r: { t: "r", c: "b" }, q: { t: "q", c: "b" }, k: { t: "k", c: "b" },
};

/**
 * يحلل FEN كامل (٦ حقول) — بيرمي Error برسالة واضحة لو الصيغة بايظة.
 * مثال: "6k1/5ppp/8/8/8/8/8/R6K w - - 0 1"
 */
export function parseFen(fen: string): GameState {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) throw new Error(`FEN ناقص (٤ حقول مطلوبة): ${fen}`);
  const [placement, turnField, castlingField, epField] = parts;

  const rows = placement.split("/");
  if (rows.length !== 8) throw new Error(`FEN لازم ٨ صفوف: ${placement}`);

  const board: (Piece | null)[] = new Array(64).fill(null);
  rows.forEach((row, i) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
      } else {
        const piece = CHAR_PIECE[ch];
        if (!piece) throw new Error(`حرف قطعة غير معروف "${ch}" في FEN: ${fen}`);
        if (file > 7) throw new Error(`صف طويل في FEN: ${placement}`);
        board[i * 8 + file] = { ...piece };
        file += 1;
      }
    }
    if (file !== 8) throw new Error(`صف مش مكتمل (${file}/8) في FEN: ${placement}`);
  });

  if (turnField !== "w" && turnField !== "b") throw new Error(`الدور لازم w أو b: ${turnField}`);
  const turn: Color = turnField;

  const castling: Castling = { wK: false, wQ: false, bK: false, bQ: false };
  if (castlingField !== "-") {
    for (const ch of castlingField) {
      if (ch === "K") castling.wK = true;
      else if (ch === "Q") castling.wQ = true;
      else if (ch === "k") castling.bK = true;
      else if (ch === "q") castling.bQ = true;
      else throw new Error(`حرف تبييت غير معروف "${ch}" في FEN: ${fen}`);
    }
  }

  let ep: number | null = null;
  if (epField !== "-") {
    if (!/^[a-h][36]$/.test(epField)) throw new Error(`مربع التجاوز غير صالح: ${epField}`);
    const fileChar = epField.charCodeAt(0) - 97;
    const rank = Number(epField[1]); // 3 أو 6 بالتسمية الشطرنجية
    ep = (8 - rank) * 8 + fileChar;
  }

  return { board, turn, castling, ep };
}
