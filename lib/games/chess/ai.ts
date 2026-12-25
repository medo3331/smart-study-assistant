/**
 * Magic Chess AI — محرك اللعب ضد الكمبيوتر.
 *
 * minimax + alpha-beta مع **تعميق تدريجي محكوم بميزانية وقت** — فالمستويات
 * العالية (ماستر/محترف) بتاخد وقت أطول بس ما بتعلقش الواجهة أبدًا.
 *
 * ٨ مستويات (Beginner → Grandmaster) + ٥ شخصيات لعب بتغيّر أسلوب الـ AI
 * من غير ما تغيّر القوة — زي ما الـ Master Spec (د5/د7) حدد.
 *
 * pure — بدون أي React أو شبكة، وبيقرأ نفس أنواع engine.ts.
 */
import {
  type Color, type GameState, type Move, type Piece,
  PIECE_VALUES, legalMoves, makeMove, inCheck, isAttacked,
} from "./engine";

const CENTER_BONUS: Record<string, number> = { p: 6, n: 12 };
function centerBonus(p: Piece, sq: number): number {
  const bonus = CENTER_BONUS[p.t];
  if (!bonus) return 0;
  const r = Math.floor(sq / 8), f = sq % 8;
  const dist = Math.max(Math.abs(2 * r - 7), Math.abs(2 * f - 7)); // 7 في النص، 1 على الحافة
  return Math.round(((8 - dist) / 7) * bonus);
}

export function evaluate(state: GameState): number {
  // من منظور الأبيض (+) — الأبيض هو اللاعب دايمًا في Magic Chess
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = state.board[sq];
    if (!p) continue;
    const v = PIECE_VALUES[p.t] + centerBonus(p, sq);
    score += p.c === "w" ? v : -v;
  }
  return score;
}

function orderMoves(state: GameState, moves: Move[]): Move[] {
  // الأكل والترقية الأول — بيقصّ فروع alpha-beta بسرعة
  return moves.slice().sort((a, b) => {
    const capA = (state.board[a.to] ? PIECE_VALUES[state.board[a.to]!.t] : 0) + (a.promo ? PIECE_VALUES[a.promo] : 0);
    const capB = (state.board[b.to] ? PIECE_VALUES[state.board[b.to]!.t] : 0) + (b.promo ? PIECE_VALUES[b.promo] : 0);
    return capB - capA;
  });
}

function search(state: GameState, depth: number, alpha: number, beta: number): number {
  if (depth === 0) return evaluate(state);
  const moves = legalMoves(state);
  if (moves.length === 0) {
    // مات أو حصر — من منظور اللي عليه الدور
    if (inCheck(state, state.turn)) return state.turn === "w" ? -99999 : 99999;
    return 0;
  }
  const maximizing = state.turn === "w";
  let best = maximizing ? -Infinity : Infinity;
  for (const m of orderMoves(state, moves)) {
    const value = search(makeMove(state, m), depth - 1, alpha, beta);
    if (maximizing) {
      best = Math.max(best, value);
      alpha = Math.max(alpha, value);
    } else {
      best = Math.min(best, value);
      beta = Math.min(beta, value);
    }
    if (beta <= alpha) break;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* المستويات — ٨ مستويات: قوة + ضجيج + ميزانية وقت لكل مستوى           */
/* ------------------------------------------------------------------ */

export type Difficulty = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export const AI_LEVELS: Record<
  Difficulty,
  { depth: number; jitter: number; budget: number; label: string; desc: string }
> = {
  1: { depth: 1, jitter: 90, budget: 200, label: "مبتدئ", desc: "أخطاء واضحة — مثالي للتعلّم" },
  2: { depth: 1, jitter: 30, budget: 300, label: "سهل", desc: "بيسيب فرص قدامك" },
  3: { depth: 2, jitter: 15, budget: 500, label: "عادي", desc: "لاعب عادي بقرارات معقولة" },
  4: { depth: 2, jitter: 0, budget: 700, label: "متوسط", desc: "يفهم التكتيكات البسيطة" },
  5: { depth: 3, jitter: 0, budget: 1000, label: "متقدم", desc: "بيخطط ويستغل الأخطاء" },
  6: { depth: 3, jitter: 0, budget: 1600, label: "خبير", desc: "بيحسب كذا نقلة قدام" },
  7: { depth: 4, jitter: 0, budget: 2200, label: "ماستر", desc: "قوي جدًا — بيعاقب أي غلطة" },
  8: { depth: 4, jitter: 0, budget: 3000, label: "محترف ♛", desc: "منافسة حقيقية — خُد وقتك" },
};

/* ------------------------------------------------------------------ */
/* الشخصيات — أسلوب لعب مختلف بنفس القوة                               */
/* ------------------------------------------------------------------ */

export type Personality = "default" | "aggressive" | "defensive" | "strategic" | "tactical" | "random";

export const AI_PERSONALITIES: readonly { id: Personality; label: string; emoji: string; desc: string }[] = [
  { id: "default", label: "متوازن", emoji: "⚖️", desc: "يلعب بأسلوبه الطبيعي" },
  { id: "aggressive", label: "هجومي", emoji: "⚔️", desc: "بيحب الهجوم والتضحيات" },
  { id: "defensive", label: "دفاعي", emoji: "🛡️", desc: "بيحافظ على الملك والقطع" },
  { id: "strategic", label: "استراتيجي", emoji: "🎯", desc: "بسيطر على المركز" },
  { id: "tactical", label: "تكتيكي", emoji: "🪤", desc: "بيدور على الفخاخ والكش" },
  { id: "random", label: "عشوائي", emoji: "🎲", desc: "أسلوب غير متوقع" },
] as const;

/**
 * تعديل شخصية اللاعب على قيمة نقلة في اتجاه تقييم `evaluate` (موجب للأبيض، سالب للأسود).
 */
function personalityAdjust(
  state: GameState,
  move: Move,
  next: GameState,
  personality: Personality,
  movedPiece: Piece,
): number {
  const victim = state.board[move.to];
  const enemy: Color = movedPiece.c === "w" ? "b" : "w";
  const givesCheck = inCheck(next, enemy);
  const sign = movedPiece.c === "w" ? 1 : -1;
  let bonus = 0;
  switch (personality) {
    case "aggressive":
      bonus = (victim ? 20 : 0) + (givesCheck ? 20 : 0);
      break;
    case "defensive":
      // القطعة اللي هتفضل معلّقة بعد النقلة = عقاب
      bonus = !victim && !isAttacked(state.board, move.to, enemy) && isAttacked(next.board, move.to, enemy)
        ? -45 : 0;
      break;
    case "strategic":
      bonus = centerBonus(movedPiece, move.to) * 2; // السحب للوسط
      break;
    case "tactical":
      bonus = (givesCheck ? 30 : 0) + (victim ? 10 : 0);
      break;
    case "random":
      bonus = (Math.random() * 2 - 1) * 120;
      break;
    default:
      bonus = 0;
  }
  return bonus * sign;
}

/** أحسن نقلة للطرف اللي عليه الدور (أبيض أو أسود) */
export function chooseAiMove(
  state: GameState,
  difficulty: Difficulty,
  personality: Personality = "default",
): Move | null {
  const moves = legalMoves(state);
  if (moves.length === 0) return null;

  const maximizing = state.turn === "w";
  const { depth, jitter, budget } = AI_LEVELS[difficulty];
  const ordered = orderMoves(state, moves);

  // ضجيج ثابت لكل نقلة — عشان التعميق التدريجي مابيقلبش الترتيب
  const noise = ordered.map(() => (jitter ? (Math.random() * 2 - 1) * jitter : 0));
  const deadline = Date.now() + budget;

  let best: Move | null = ordered[0];
  for (let d = 1; d <= depth; d++) {
    let bestValue = maximizing ? -Infinity : Infinity;
    let bestThis: Move | null = null;
    let completed = true;
    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      const next = makeMove(state, m);
      const movedPiece = state.board[m.from]!;
      const value =
        search(next, d - 1, -Infinity, Infinity)
        + noise[i]
        + personalityAdjust(state, m, next, personality, movedPiece);
      if (maximizing ? value > bestValue : value < bestValue) {
        bestValue = value;
        bestThis = m;
      }
      if (Date.now() > deadline) { completed = false; break; }
    }
    if (bestThis && (completed || d === 1)) best = bestThis;
    if (!completed) break; // خلص الوقت — آخر عمق مكمل هو الأفضل المتاح
  }
  return best;
}

/** أحسن نقلة لأي طرف بعمق محدد — لتحليل المباريات (Game Review) */
export function bestMove(state: GameState, depth: number): { move: Move; value: number } | null {
  const moves = legalMoves(state);
  if (moves.length === 0) return null;
  const maximizing = state.turn === "w";
  let best: { move: Move; value: number } | null = null;
  let bestValue = maximizing ? -Infinity : Infinity;
  for (const m of orderMoves(state, moves)) {
    const value = search(makeMove(state, m), depth - 1, -Infinity, Infinity);
    if (maximizing ? value > bestValue : value < bestValue) {
      bestValue = value;
      best = { move: m, value };
    }
  }
  return best;
}
