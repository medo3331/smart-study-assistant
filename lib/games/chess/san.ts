/**
 * Magic Chess — تدوين SAN القياسي (Standard Algebraic Notation).
 *
 * مثال: e4 · Nf3 · exd5 · O-O · O-O-O · Nbd2 · e8=Q+ · Qh4#
 * pure — بدون React.
 */
import {
  FILES, legalMoves, makeMove, sqName, status,
  type GameState, type Move, type PieceType,
} from "./engine";

const SAN_LETTER: Record<PieceType, string> = {
  p: "",
  n: "N",
  b: "B",
  r: "R",
  q: "Q",
  k: "K",
};

/** تحويل نقلة إلى صيغة SAN القياسية */
export function toSan(state: GameState, move: Move, nextState?: GameState): string {
  const piece = state.board[move.from];
  if (!piece) return `${sqName(move.from)}-${sqName(move.to)}`;

  const next = nextState ?? makeMove(state, move);
  const nextStatus = status(next);
  const suffix = nextStatus === "checkmate" ? "#" : nextStatus === "check" ? "+" : "";

  if (move.flag === "castle") {
    const castle = move.to % 8 === 6 ? "O-O" : "O-O-O";
    return `${castle}${suffix}`;
  }

  const isCapture = Boolean(state.board[move.to]) || move.flag === "ep";
  const dest = sqName(move.to);

  if (piece.t === "p") {
    const capturePrefix = isCapture ? `${FILES[move.from % 8]}x` : "";
    const promoSuffix = move.promo ? `=${move.promo.toUpperCase()}` : "";
    return `${capturePrefix}${dest}${promoSuffix}${suffix}`;
  }

  // إزالة اللبس لو في قطعتين من نفس النوع يقدروا يوصلوا لنفس المربع
  let disambig = "";
  if (piece.t !== "k") {
    const peers = legalMoves(state).filter(
      (m) =>
        m.from !== move.from &&
        m.to === move.to &&
        state.board[m.from]?.t === piece.t &&
        state.board[m.from]?.c === piece.c,
    );
    if (peers.length > 0) {
      const fromFile = move.from % 8;
      const fromRank = Math.floor(move.from / 8);
      const sameFile = peers.some((m) => m.from % 8 === fromFile);
      const sameRank = peers.some((m) => Math.floor(m.from / 8) === fromRank);
      if (!sameFile) disambig = FILES[fromFile];
      else if (!sameRank) disambig = String(8 - fromRank);
      else disambig = sqName(move.from);
    }
  }

  const captureMark = isCapture ? "x" : "";
  return `${SAN_LETTER[piece.t]}${disambig}${captureMark}${dest}${suffix}`;
}
