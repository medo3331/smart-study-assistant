/**
 * Magic Chess — بنك الألغاز (Phase 5).
 *
 * ألغاز مختارة بعناية: mate-in-1 ومات-اتنين كلاسيكي — وكلها بيتحقق منها
 * آليًا في tests (النقلة حل قانوني + النتيجة مات) عشان ما يدخلش غلط للمنصة.
 *
 * pure — بدون React.
 */
import { parseFen } from "./fen";
import { legalMoves, makeMove, sqName, status, type GameState, type Move } from "./engine";
export type Puzzle = {
  id: string;
  fen: string;
  /** الحل بالترتيب — "e2e4" (وممكن "e7e8q" مع ترقية) */
  solution: string[];
  mateIn: 1 | 2;
  type: string;
  hint: string;
};

export const PUZZLES: readonly Puzzle[] = [
  {
    id: "backrank-rook",
    fen: "6k1/5ppp/8/8/8/8/8/R6K w - - 0 1",
    solution: ["a1a8"],
    mateIn: 1,
    type: "مات الصف الأخير",
    hint: "الملك محبوس ورا بيادقه — في خط مفتوح على الصف الثامن.",
  },
  {
    id: "scholars-mate",
    fen: "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w kq - 0 1",
    solution: ["f3f7"],
    mateIn: 1,
    type: "مات الطالب",
    hint: "الملكة والفيل شغالين على f7 — النقطة أضعف حاجة في البداية.",
  },
  {
    id: "fools-mate",
    fen: "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b kq - 0 1",
    solution: ["d8h4"],
    mateIn: 1,
    type: "مات الغبي (الأسود يلعب)",
    hint: "الأبيض فتح خطوطه على ملكه — خط قصير للملكة.",
  },
  {
    id: "queen-king-mate",
    fen: "7k/5K2/6Q1/8/8/8/8/8 w - - 0 1",
    solution: ["g6g7"],
    mateIn: 1,
    type: "مات أساسي",
    hint: "ملكك بيحمي المربعات — قرّب الملكة خطوة.",
  },
  {
    id: "ladder-mate",
    fen: "7k/R7/1R6/8/8/8/8/7K w - - 0 1",
    solution: ["b6b8"],
    mateIn: 1,
    type: "مات السلم",
    hint: "رخين على صفين متتاليين — واحد فيهم يقفل الخروج.",
  },
  {
    id: "backrank-queen",
    fen: "6k1/5ppp/8/8/8/8/8/K2Q4 w - - 0 1",
    solution: ["d1d8"],
    mateIn: 1,
    type: "مات الصف الأخير",
    hint: "الملكة بترى الصف الثامن كله من بعيد.",
  },
  {
    id: "smothered-mate",
    fen: "6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1",
    solution: ["h6f7"],
    mateIn: 1,
    type: "مات خنق",
    hint: "الملك محبوس بجنوده — الحصان بس اللي يوصله.",
  },
  {
    id: "qd8-sac-mate2",
    fen: "r1b2k1r/ppp1bppp/8/1B1Q4/5q2/2P5/PPP2PPP/R3R1K1 w - - 0 1",
    solution: ["d5d8", "e1e8"],
    mateIn: 2,
    type: "تضحية بالملكة",
    hint: "نقلة تضحية تجبر الفيل، وبعدين الرخ يخلص — الفيل بيبّيتك على e8.",
  },
];

/** موضع البازل بـ GameState جاهز */
export function puzzleState(p: Puzzle): GameState {
  return parseFen(p.fen);
}

/** هل النقلة بتاعة المستخدم هي خطوة الحل الجاية؟ */
export function isSolutionStep(p: Puzzle, step: number, move: Move): boolean {
  const sol = p.solution[step];
  if (!sol) return false;
  const from = sol.charCodeAt(0) - 97;
  const to = sol.charCodeAt(2) - 97;
  const fromRank = Number(sol[1]);
  const toRank = Number(sol[3]);
  const fromSq = (8 - fromRank) * 8 + from;
  const toSq = (8 - toRank) * 8 + to;
  if (move.from !== fromSq || move.to !== toSq) return false;
  const promo = sol[4] as PiecePromo | undefined;
  return move.promo ? promo === move.promo : true;
}

type PiecePromo = "q" | "r" | "b" | "n";

/** وصف الحل كنص (بعد الحل أو الفشل) */
export function solutionText(p: Puzzle): string {
  return p.solution
    .map((step) => {
      const from = sqName((8 - Number(step[1])) * 8 + (step.charCodeAt(0) - 97));
      const to = sqName((8 - Number(step[3])) * 8 + (step.charCodeAt(2) - 97));
      return `${from} → ${to}`;
    })
    .join(" ثم ");
}

/** تحقق آلي: الحل قانوني ومات — بيستخدم في الاختبارات */
export function validatePuzzle(p: Puzzle): { ok: boolean; error?: string } {
  try {
    let state = puzzleState(p);
    for (let step = 0; step < p.solution.length; step++) {
      const sol = p.solution[step];
      const from = (8 - Number(sol[1])) * 8 + (sol.charCodeAt(0) - 97);
      const to = (8 - Number(sol[3])) * 8 + (sol.charCodeAt(2) - 97);
      const promo = sol[4] as Move["promo"] | undefined;
      const legal = legalMoves(state);
      const move = legal.find((m) => m.from === from && m.to === to && (promo ? m.promo === promo : true));
      if (!move) return { ok: false, error: `خطوة الحل ${step + 1} (${sol}) مش قانونية` };
      state = makeMove(state, move);
      if (step === p.solution.length - 1) {
        if (status(state) !== "checkmate") return { ok: false, error: `آخر خطوة (${sol}) مش كش مات` };
      } else {
        // مات-اتنين: رد الخصم لازم يكون إجباري (نقلة واحدة بس) — نلعبه ونكمّل
        const replies = legalMoves(state);
        if (replies.length !== 1) {
          return { ok: false, error: `رد الخصم مش إجباري بعد (${sol}) — عنده ${replies.length} نقلات` };
        }
        state = makeMove(state, replies[0]);
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
