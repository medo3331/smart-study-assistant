/**
 * Magic Chess — Game Review (Phase 5).
 *
 * تحليل كل نقلة بعد المباراة بعمق ثابت (3) بمحركنا — من غير أي تكلفة سيرفر:
 *   - مقارنة قيمة النقلة اللي اتلعبت بأحسن نقلة ممكنة (فرق خسارة التقييم).
 *   - تصنيف: أفضل / كويسة / غير دقيقة / غلطة / بلندر.
 *   - دقة لكل طرف + أسوأ اللحظات.
 *   - **«اشرح غلطتي»**: شرح مصري بسيط لكل نقلة من بيانات المحرك نفسه
 *     (إيه اللي اتباع، إيه أحسن رد للخصم، هل كان في مات فات).
 *
 * pure — بدون React. (Stockfish WASM كمحرك أعمق — مرحلة جاية).
 */
import {
  legalMoves, makeMove, status, sqName, isAttacked, PIECE_VALUES,
  type GameState, type Move, type PieceType,
} from "./engine";
import { bestMove } from "./ai";

export type MoveClass = "brilliant" | "best" | "good" | "inaccuracy" | "mistake" | "blunder";

export const CLASS_LABEL: Record<MoveClass, string> = {
  brilliant: "نقلة أسطورية",
  best: "أفضل نقلة",
  good: "كويسة",
  inaccuracy: "غير دقيقة",
  mistake: "غلطة",
  blunder: "بلندر",
};

export const CLASS_EMOJI: Record<MoveClass, string> = {
  brilliant: "🤯",
  best: "⭐",
  good: "✅",
  inaccuracy: "🟡",
  mistake: "🟠",
  blunder: "🔴",
};

export type ReviewedMove = {
  ply: number; // 1-based
  side: "w" | "b";
  from: number;
  to: number;
  san: string;
  cls: MoveClass;
  /** كم سنتي‑بيدق خسرت النقلة عن الأحسن */
  loss: number;
  explanation: string;
  /** أحسن بديل كان متاح — لسهم الأفضل في المراجعة */
  best: { from: number; to: number } | null;
};

export type GameReview = {
  moves: ReviewedMove[];
  whiteAccuracy: number;
  blackAccuracy: number;
  worst: ReviewedMove[]; // أسوأ ٣ لحظات
  whiteBest: number; // عدد النقلات الأفضل
  blackBest: number;
};

export const REVIEW_DEPTH = 3;

const AR_PIECE: Record<PieceType, string> = { p: "بيدق", n: "حصان", b: "فيل", r: "رخ", q: "ملكة", k: "ملك" };

/** قيمة البحث بعد النقلة — من منظور الأبيض (مطابق لـ ai.ts) */
function evalAfterMove(state: GameState, depth: number): number {
  // استخدم bestMove بعمق واحد أقل — نفس دقة البحث الداخلي
  const bm = bestMove(state, Math.max(1, depth));
  return bm ? bm.value : 0;
}

/** شرح النقلة — من بيانات المحرك، بلغة الطالب */
function explain(
  stateBefore: GameState,
  move: Move,
  next: GameState,
  best: { move: Move; value: number } | null,
  actualValue: number,
  bestValue: number,
  cls: MoveClass,
): string {
  const mover = stateBefore.turn;
  const opponent: "w" | "b" = mover === "w" ? "b" : "w";
  const victim = stateBefore.board[move.to];
  const moved = stateBefore.board[move.from];

  const parts: string[] = [];

  if (cls === "brilliant") {
    parts.push("نقلة أسطورية! 🤯 ضحّيت بقطعة قيمة ولو الخصم أكلها هيتصعّد الوضع لصالحك — شجاعة محسوبة!");
  } else if (cls === "best") {
    parts.push("أحسن نقلة في الموقف 👏 كمّل كده!");
  } else {
    // كان في مات فات؟
    if (best) {
      const afterBest = makeMove(stateBefore, best.move);
      if (status(afterBest) === "checkmate") {
        parts.push(`كان عندك كش مات وفاتك! 😱 (${sqName(best.move.from)} → ${sqName(best.move.to)})`);
      } else if (best.move.to !== move.to || victim) {
        const bestVictim = stateBefore.board[best.move.to];
        if (bestVictim && !victim) {
          parts.push(`كان فيك تأكل ${AR_PIECE[bestVictim.t]} في ${sqName(best.move.to)} ومسيته.`);
        }
      }
    }
    // القطعة اللي اتحركت بقت معلّقة؟
    if (moved && isAttacked(next.board, move.to, opponent) && moved.t !== "k") {
      parts.push(`${AR_PIECE[moved.t]} في ${sqName(move.to)} بقى مهدد وممكن يتباع.`);
    }
    // الخصم عنده رد قوي؟
    const reply = bestMove(next, 2);
    if (reply) {
      const replyVictim = next.board[reply.move.to];
      if (replyVictim) {
        parts.push(`أحسن رد للخصم: أكل ${AR_PIECE[replyVictim.t]} في ${sqName(reply.move.to)}.`);
      } else if (status(next) !== "checkmate" && (cls === "mistake" || cls === "blunder")) {
        parts.push(`الخصم هيستغل الموقف بنقلة ${sqName(reply.move.from)} → ${sqName(reply.move.to)}.`);
      }
    }
    const loss = Math.abs(bestValue - actualValue);
    if (parts.length === 0) {
      parts.push(loss >= 100
        ? "النقلة فقدت عليك مادة — دور على الأحسن قبل ما تتحرك."
        : "النقلة مش أحسن حاجة — بس مش كارثة.");
    }
  }

  if (status(next) === "check") parts.push("ودي نقلة كش — ركز في رد الخصم.");
  return parts.join(" ");
}

function classify(loss: number): MoveClass {
  if (loss < 1) return "best";
  if (loss <= 30) return "good";
  if (loss <= 80) return "inaccuracy";
  if (loss <= 200) return "mistake";
  return "blunder";
}

/**
 * تحليل نقلة واحدة — لصفحة المراجعة (بتنادى ply بـ ply بين كل واحدة
 * فتحة للواجهة عشان شريط التقدم يشتغل).
 */
export function analyzeOne(
  state: GameState,
  m: { from: number; to: number; promo?: string | null },
  ply: number,
): { review: ReviewedMove; next: GameState } | null {
  const side = state.turn;
  const moved = state.board[m.from];

  const legal = legalMoves(state).filter((x) => x.from === m.from && x.to === m.to);
  if (legal.length === 0) return null; // بيانات تالفة
  const wanted = (m.promo ?? "q") as Move["promo"];
  const move = legal.find((x) => x.promo === wanted) ?? legal[0];

  const best = bestMove(state, REVIEW_DEPTH);
  const bestValue = best ? best.value : 0;
  const actualValue = evalAfterMove(makeMove(state, move), REVIEW_DEPTH - 1);

  // لو النقلة اللي اتلعبت هي نفسها أحسن نقلة عند المحرك — الخسارة صفر
  // (مقارنة القيم بين عمقين مختلفين بتضخّم الخسارة زور، وبتكسر التضحيات
  // اللي شكلها خسارة مادة على عمق ضحل بس هي الأقوى فعلًا)
  const isEngineBest = Boolean(best
    && best.move.from === move.from && best.move.to === move.to
    && (best.move.promo ?? null) === (move.promo ?? null));

  // الخسارة من منظور اللاعب اللي عليه الدور
  const maximizing = side === "w";
  const loss = isEngineBest ? 0
    : Math.max(0, Math.round(maximizing ? bestValue - actualValue : actualValue - bestValue));
  let cls = classify(loss);
  const next = makeMove(state, move);
  const victim = state.board[move.to];

  // 🤯 النقلة الأسطورية: تضحية بمادة (قطعة قيمة تنزل مربع معروض للأكل
  // من غير مقابل فوري). التضحية شكلها خسارة على العمق الضحل — فبنأكد
  // ببحث أعمق (للتضحيات بس) إنها فعلًا أحسن نقلة قبل ما نسميها أسطورية.
  const movedVal = moved ? PIECE_VALUES[moved.t] : 0;
  const victimVal = victim ? PIECE_VALUES[victim.t] : 0;
  const sacrificed = movedVal >= 300 && victimVal < movedVal
    && isAttacked(next.board, move.to, side === "w" ? "b" : "w");
  if (sacrificed) {
    const deep = bestMove(state, REVIEW_DEPTH + 1);
    const deepSame = Boolean(deep
      && deep.move.from === move.from && deep.move.to === move.to
      && (deep.move.promo ?? null) === (move.promo ?? null));
    if (deepSame) cls = "brilliant";
  }

  const san = `${moved ? AR_PIECE[moved.t] : ""} ${sqName(move.from)}${victim ? "×" : "–"}${sqName(move.to)}`;
  return {
    review: {
      ply, side, from: move.from, to: move.to, san, cls, loss,
      explanation: explain(state, move, next, best, actualValue, bestValue, cls),
      best: best ? { from: best.move.from, to: best.move.to } : null,
    },
    next,
  };
}

/**
 * يحلل كامل المباراة — moves بصيغة {from,to,promo} (من AI page أو أونلاين).
 * عايز يتنادى في حلقة async مع progress عشان ما يعلقش الواجهة.
 */
export function reviewGame(
  moves: readonly { from: number; to: number; promo?: string | null }[],
  start: GameState,
): GameReview {
  const reviews: ReviewedMove[] = [];
  let state = start;

  for (let i = 0; i < moves.length; i++) {
    const result = analyzeOne(state, moves[i], i + 1);
    if (!result) break; // بيانات تالفة — نوقف باللي اتحلل
    reviews.push(result.review);
    state = result.next;
    if (status(state) === "checkmate" || status(state) === "stalemate") break;
  }

  const acc = (side: "w" | "b") => {
    const mine = reviews.filter((r) => r.side === side);
    if (mine.length === 0) return 0;
    const avgLoss = mine.reduce((s, r) => s + r.loss, 0) / mine.length;
    return Math.max(0, Math.min(100, Math.round(100 - avgLoss * 0.35)));
  };

  return {
    moves: reviews,
    whiteAccuracy: acc("w"),
    blackAccuracy: acc("b"),
    worst: reviews.filter((r) => r.cls === "blunder" || r.cls === "mistake")
      .sort((a, b) => b.loss - a.loss).slice(0, 3),
    whiteBest: reviews.filter((r) => r.side === "w" && r.cls === "best").length,
    blackBest: reviews.filter((r) => r.side === "b" && r.cls === "best").length,
  };
}
