import {
  initialGame, legalMoves, makeMove, PIECE_VALUES,
  type Piece, type PieceType,
} from "./engine";
import { toSan } from "./san";

/**
 * Magic Chess Online — Phase 2 + 3 (Master Spec).
 *
 * فئات الوقت (نفس روح Bullet/Blitz/Rapid/Classical من المواصفة) + أنواع
 * صفوف المباراة والـ Rating — مشتركة بين الواجهة وroute النقلات.
 *
 * pure — بدون React.
 */

export type ChessCategory = "bullet" | "blitz" | "rapid" | "classical";

export type TimeControl = {
  category: ChessCategory;
  label: string;
  /** دقائق + زمن إضافي لكل نقلة (increment) */
  initialSeconds: number;
  incrementSeconds: number;
};

/** فئات الوقت المعتمدة — قيمها ثابتة عقد مع db/125 والاختبارات */
export const TIME_CONTROLS: readonly TimeControl[] = [
  { category: "bullet", label: "سريعة جدًا ⚡ 2+1", initialSeconds: 120, incrementSeconds: 1 },
  { category: "blitz", label: "برق 🔥 5+0", initialSeconds: 300, incrementSeconds: 0 },
  { category: "rapid", label: "سريعة ⏱️ 10+5", initialSeconds: 600, incrementSeconds: 5 },
  { category: "classical", label: "كلاسيك 🧠 30+0", initialSeconds: 1800, incrementSeconds: 0 },
];

export function timeControlByCategory(c: string): TimeControl | undefined {
  return TIME_CONTROLS.find((t) => t.category === c);
}

export const CATEGORY_NAMES: Record<ChessCategory, string> = {
  bullet: "Bullet",
  blitz: "Blitz",
  rapid: "Rapid",
  classical: "Classical",
};

/** صف الـ Rating للاعب — من chess_ratings */
export type ChessRatingsRow = {
  bullet: number;
  blitz: number;
  rapid: number;
  classical: number;
  wins: number;
  losses: number;
  draws: number;
};

/** صف مباراة أونلاين — من chess_games (db/125) */
export type ChessGameRow = {
  id: string;
  white: string;
  black: string;
  category: ChessCategory;
  initial_seconds: number;
  increment_seconds: number;
  rated: boolean;
  status: "active" | "finished" | "aborted";
  state: {
    board: ({ t: string; c: "w" | "b" } | null)[];
    turn: "w" | "b";
    castling: { wK: boolean; wQ: boolean; bK: boolean; bQ: boolean };
    ep: number | null;
  };
  moves: { from: number; to: number; promo?: string | null }[];
  white_ms: number;
  black_ms: number;
  last_move_at: string;
  result: "white" | "black" | "draw" | null;
  result_reason: string | null;
};

/** تنسيق ميلي ثانية إلى mm:ss للساعة */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** الوقت المتبقي الفعلي لمن عليه الدور — الساعة بتجري من last_move_at */
export function remainingMs(game: ChessGameRow, now: number): { white: number; black: number } {
  const elapsed = game.status === "active" ? Math.max(0, now - new Date(game.last_move_at).getTime()) : 0;
  const mover = game.state.turn;
  return {
    white: Math.max(0, (mover === "w" ? game.white_ms - elapsed : game.white_ms)),
    black: Math.max(0, (mover === "b" ? game.black_ms - elapsed : game.black_ms)),
  };
}

/* ------------------------------------------------------------------ */
/* الألقاب — Bronze → Magic Legend (Phase 4)                           */
/* ------------------------------------------------------------------ */

export type ChessRank = {
  id: string;
  name: string;
  emoji: string;
  min: number;
  max: number;
  color: string;
};

/** ألقاب الـ Rating — كل فئة وقت بتاخد لقبها من نفس العتبات (نفس روح chess.com) */
export const CHESS_RANKS: readonly ChessRank[] = [
  { id: "bronze", name: "برونز", emoji: "🥉", min: 100, max: 1149, color: "#b45309" },
  { id: "silver", name: "فضي", emoji: "🥈", min: 1150, max: 1349, color: "#64748b" },
  { id: "gold", name: "ذهبي", emoji: "🥇", min: 1350, max: 1549, color: "#d97706" },
  { id: "platinum", name: "بلاتيني", emoji: "💠", min: 1550, max: 1749, color: "#0891b2" },
  { id: "diamond", name: "ماسي", emoji: "💎", min: 1750, max: 1949, color: "#2563eb" },
  { id: "master", name: "ماستر", emoji: "🎖️", min: 1950, max: 2199, color: "#7c3aed" },
  { id: "grandmaster", name: "جراندماستر", emoji: "♟️", min: 2200, max: 2399, color: "#dc2626" },
  { id: "legend", name: "ماجيك ليجند", emoji: "👑", min: 2400, max: 99999, color: "#eab308" },
];

/** لقب الـ Rating — أقل من 100 بيرجع برونز */
export function rankFor(rating: number): ChessRank {
  return CHESS_RANKS.find((r) => rating >= r.min && rating <= r.max) ?? CHESS_RANKS[0];
}

/** مربعات التمهيد للـ Premove أثناء دور الخصم (بتسمح بنقلات القطعة بغض النظر عن العوائق) */
export function premoveTargets(board: readonly (Piece | null)[], from: number): Set<number> {
  const out = new Set<number>();
  const piece = board[from];
  if (!piece) return out;
  const r = Math.floor(from / 8), f = from % 8;
  const add = (nr: number, nf: number) => {
    if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) out.add(nr * 8 + nf);
  };
  const rays = (dirs: [number, number][]) => {
    for (const [dr, df] of dirs) {
      let nr = r + dr, nf = f + df;
      while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
        out.add(nr * 8 + nf);
        nr += dr; nf += df;
      }
    }
  };

  switch (piece.t) {
    case "p": {
      const dir = piece.c === "w" ? -1 : 1;
      const startRank = piece.c === "w" ? 6 : 1;
      add(r + dir, f);
      if (r === startRank) add(r + 2 * dir, f);
      add(r + dir, f - 1);
      add(r + dir, f + 1);
      break;
    }
    case "n":
      for (const [dr, df] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
        add(r + dr, f + df);
      }
      break;
    case "b": rays([[-1, -1], [-1, 1], [1, -1], [1, 1]]); break;
    case "r": rays([[-1, 0], [1, 0], [0, -1], [0, 1]]); break;
    case "q": rays([[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]]); break;
    case "k": {
      for (let dr = -1; dr <= 1; dr++) for (let df = -1; df <= 1; df++) {
        if (dr || df) add(r + dr, f + df);
      }
      const homeR = piece.c === "w" ? 7 : 0;
      if (r === homeR && f === 4) { add(homeR, 6); add(homeR, 2); }
      break;
    }
  }
  return out;
}

export type OnlineTimeline = {
  sanList: string[];
  capturedByWhite: PieceType[];
  capturedByBlack: PieceType[];
  materialDiffWhite: number;
};

/** استخراج سجل SAN والأسرى وميزان المادة من نقلات المباراة الأونلاين */
export function deriveGameTimeline(
  moves: readonly { from: number; to: number; promo?: string | null }[],
): OnlineTimeline {
  let state = initialGame();
  const sanList: string[] = [];
  const capturedByWhite: PieceType[] = [];
  const capturedByBlack: PieceType[] = [];

  for (const raw of moves) {
    const candidates = legalMoves(state).filter((m) => m.from === raw.from && m.to === raw.to);
    if (candidates.length === 0) break;
    const wanted = (raw.promo ?? "q") as PieceType;
    const move = candidates.find((m) => m.promo === wanted) ?? candidates[0];
    const victimType: PieceType | null = move.flag === "ep" ? "p" : (state.board[move.to]?.t ?? null);
    const next = makeMove(state, move);
    sanList.push(toSan(state, move, next));
    if (victimType) {
      if (state.turn === "w") capturedByWhite.push(victimType);
      else capturedByBlack.push(victimType);
    }
    state = next;
  }

  let d = 0;
  for (const p of state.board) {
    if (!p || p.t === "k") continue;
    d += p.c === "w" ? PIECE_VALUES[p.t] : -PIECE_VALUES[p.t];
  }

  return {
    sanList,
    capturedByWhite,
    capturedByBlack,
    materialDiffWhite: Math.round(d / 100),
  };
}
