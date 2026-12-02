"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PageShell, DataNotice } from "@/app/dashboard/components/PageShell";
import {
  legalMoves, makeMove, status, findKing, type GameState, type Piece,
} from "@/lib/games/chess/engine";
import {
  PUZZLES, puzzleState, isSolutionStep, solutionText,
  type Puzzle,
} from "@/lib/games/chess/puzzles";
import { BOARD_THEMES, boardThemeById, loadSettings, type ChessSettings } from "@/lib/games/chess/boards";
import { chooseAiMove } from "@/lib/games/chess/ai";
import { playSound } from "@/lib/games/chess/sounds";
import BoardView, { type BoardLastMove } from "@/app/games/chess/BoardView";

/**
 * 🧩 ألغاز الشطرنج — Phase 5 (Master Spec).
 *
 * - لغز اليوم: بيتغير كل يوم (index باليوم).
 * - تدريب حر: ألغاز متسلسلة بنظام Puzzle Rating محلي (بدأ 800).
 * - مات في 1 ومات في 2 — بعد نقلة المستخدم الصحيحة، الخصم بيلعب رده
 *   بـ محركنا (وفي مات-اتنين الرد مفروض).
 */

const PUZZLE_STATS_KEY = "magic-chess-puzzle-stats";

type PuzzleStats = { rating: number; streak: number; bestStreak: number; solved: string[]; failed: string[] };

function loadStats(): PuzzleStats {
  try {
    const raw = localStorage.getItem(PUZZLE_STATS_KEY);
    if (raw) return { rating: 800, streak: 0, bestStreak: 0, solved: [], failed: [], ...(JSON.parse(raw) as Partial<PuzzleStats>) };
  } catch { /* جديد */ }
  return { rating: 800, streak: 0, bestStreak: 0, solved: [], failed: [] };
}

function saveStats(s: PuzzleStats): void {
  try { localStorage.setItem(PUZZLE_STATS_KEY, JSON.stringify(s)); } catch { /* تجاهل */ }
}

/** لغز اليوم — index ثابت لكل يوم */
function dailyIndex(): number {
  const now = new Date();
  const dayOfYear = Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86_400_000);
  return dayOfYear % PUZZLES.length;
}

type Mode = "daily" | "practice";

export default function ChessPuzzlesPage() {
  const [settings, setSettings] = useState<ChessSettings | null>(null);
  const [mode, setMode] = useState<Mode>("daily");
  const [index, setIndex] = useState(() => dailyIndex());
  const [state, setState] = useState<GameState | null>(null);
  const [step, setStep] = useState(0); // خطوة الحل الجاية
  const [selected, setSelected] = useState<number | null>(null);
  const [status_, setStatus_] = useState<"solving" | "solved" | "failed">("solving");
  const [showHint, setShowHint] = useState(false);
  const [lastMove, setLastMove] = useState<BoardLastMove>(null);
  const [flippedBase, setFlippedBase] = useState(false); // اتجاه ثابت للغز — مش بيتغير مع النقلات
  const [stats, setStats] = useState<PuzzleStats>({ rating: 800, streak: 0, bestStreak: 0, solved: [], failed: [] });
  const [thinking, setThinking] = useState(false);

  const puzzle: Puzzle = PUZZLES[index % PUZZLES.length];

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating settings/stats from localStorage after mount — intentional external-store sync (SSR-safe)
    setSettings(loadSettings());
    setStats(loadStats());
  }, []);

  const loadPuzzle = useCallback((p: Puzzle) => {
    const s = puzzleState(p);
    setState(s);
    setFlippedBase(s.turn === "b");
    setStep(0);
    setSelected(null);
    setStatus_("solving");
    setShowHint(false);
    setLastMove(null);
  }, []);

  // ضبط حالة الغز أثناء الرندر عند تغيّر الغز (نمط React الموصى به بدل effect)
  const [prevPuzzle, setPrevPuzzle] = useState<Puzzle | null>(null);
  if (prevPuzzle !== puzzle) {
    setPrevPuzzle(puzzle);
    loadPuzzle(puzzle);
  }

  const advance = useCallback((correct: boolean) => {
    setStats((s) => {
      const next: PuzzleStats = correct
        ? {
            rating: s.rating + 12, streak: s.streak + 1,
            bestStreak: Math.max(s.bestStreak, s.streak + 1),
            solved: s.solved.includes(puzzle.id) ? s.solved : [...s.solved, puzzle.id],
            failed: s.failed,
          }
        : {
            rating: Math.max(100, s.rating - 8), streak: 0,
            bestStreak: s.bestStreak,
            solved: s.solved,
            failed: s.failed.includes(puzzle.id) ? s.failed : [...s.failed, puzzle.id],
          };
      saveStats(next);
      return next;
    });
  }, [puzzle.id]);

  /** لغز التاني: من لغز اليوم → يبدأ تدريب حر؛ من التدريب → اللغز اللي بعده */
  const nextPuzzle = useCallback(() => {
    if (mode === "daily") {
      setMode("practice");
      setIndex((dailyIndex() + 1) % PUZZLES.length);
    } else {
      setIndex((i) => (i + 1) % PUZZLES.length);
    }
  }, [mode]);

  /** نقلة الخصم — في مات-اتنين بين الطلبين (الرد مفروض) */
  const opponentReply = useCallback((current: GameState) => {
    setThinking(true);
    window.setTimeout(() => {
      const move = chooseAiMove(current, 4); // الرد إجباري — أي مستوى هيختاره
      if (move) {
        const victim = current.board[move.to];
        const next = makeMove(current, move);
        setState(next);
        setLastMove({ from: move.from, to: move.to, capture: Boolean(victim) });
        if (settings?.sound) playSound(victim ? "capture" : "move", true);
      }
      setThinking(false);
    }, 400);
  }, [settings?.sound]);

  const onSquare = (sq: number) => {
    if (!state || status_ !== "solving" || thinking) return;
    const piece: Piece | null = state.board[sq];

    if (selected !== null) {
      const move = legalMoves(state).find((m) => m.from === selected && m.to === sq);
      if (move) {
        if (isSolutionStep(puzzle, step, move)) {
          // نقلة صح
          const victim = state.board[move.to];
          const next = makeMove(state, move);
          setState(next);
          setLastMove({ from: move.from, to: move.to, capture: Boolean(victim) });
          setSelected(null);
          if (settings?.sound) {
            playSound(victim ? "capture" : "move", true);
            if (status(next) === "check") playSound("check", true);
          }
          const isFinal = step === puzzle.solution.length - 1;
          if (isFinal) {
            setStatus_("solved");
            advance(true);
          } else {
            setStep(step + 1);
            opponentReply(next);
          }
        } else {
          // غلط
          setStatus_("failed");
          advance(false);
          if (settings?.sound) playSound("lose", true);
        }
        return;
      }
    }
    const sideToMove = state.turn;
    if (piece && piece.c === sideToMove) setSelected(sq);
    else setSelected(null);
  };

  const targets = useMemo(() => {
    if (!state || selected === null || status_ !== "solving") return new Set<number>();
    return new Set(legalMoves(state).filter((m) => m.from === selected).map((m) => m.to));
  }, [state, selected, status_]);

  const checkedKing = useMemo(() => {
    if (!state) return -1;
    const st = status(state);
    if (st !== "check" && st !== "checkmate") return -1;
    return findKing(state.board, state.turn);
  }, [state]);

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="🧩 ألغاز الشطرنج"
      lede="لغز كل يوم + تدريب حر بنظام Puzzle Rating — الحل الصح بيرفع راتنجك."
      action={
        <>
          <Link className="btn btn-quiet text-sm" href="/games/chess">♟️ رجوع للشطرنج</Link>
        </>
      }
    >
      <DataNotice message="الألغاز دي مبنية على محرك الشطرنج بتاعنا — كل حل اتأكدنا إنه مات صحيح 100%." />

      {/* إحصائياتك */}
      <section className="grid grid-cols-3 gap-2 text-center">
        <div className="sheet-card p-3">
          <p className="mono text-2xl font-bold text-marker">{stats.rating}</p>
          <p className="text-xs text-ink-soft">Puzzle Rating</p>
        </div>
        <div className="sheet-card p-3">
          <p className="mono text-2xl font-bold">{stats.streak} 🔥</p>
          <p className="text-xs text-ink-soft">سلسلة الحالي</p>
        </div>
        <div className="sheet-card p-3">
          <p className="mono text-2xl font-bold">{stats.bestStreak}</p>
          <p className="text-xs text-ink-soft">أطول سلسلة · حللت {stats.solved.length}</p>
        </div>
      </section>

      {/* التبويبات */}
      <div className="flex justify-center gap-2">
        <button className={`btn text-sm ${mode === "daily" ? "btn-marker" : "btn-quiet"}`} onClick={() => { setMode("daily"); setIndex(dailyIndex()); }}>📅 لغز اليوم</button>
        <button className={`btn text-sm ${mode === "practice" ? "btn-marker" : "btn-quiet"}`} onClick={() => setMode("practice")}>🎯 تدريب حر</button>
      </div>

      {state && (
        <>
          <section className="sheet-card space-y-1 p-4 text-center">
            <p className="text-sm font-bold">{puzzle.type} — {puzzle.mateIn === 1 ? "مات في نقلة" : "مات في نقلتين"} · الأبيض/الأسود: {state.turn === "w" ? "عليك انت تلعب بالأبيض" : "عليك تلعب بالأسود"}</p>
          </section>

          <div className="mx-auto w-full max-w-[512px] pb-1" dir="ltr">
            <BoardView
              state={state}
              theme={settings ? boardThemeById(settings.theme) : BOARD_THEMES[0]}
              pieceSet={settings?.pieceSet ?? "classic"}
              showLegal={settings?.showLegal ?? true}
              coords={settings?.coords ?? true}
              flipped={flippedBase}
              selected={selected}
              targetSet={targets}
              lastMove={lastMove}
              checkedKing={checkedKing}
              onSquare={onSquare}
              myColor={status_ === "solving" && !thinking ? state.turn : null}
            />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="tag">
              {status_ === "solved" ? "🎉 حليتها! +12 Rating" : status_ === "failed" ? "❌ مش دي — ظهّر الحل" : thinking ? "الخصم بيرد…" : "لقيت المات؟"}
            </span>
            <button className="btn btn-quiet text-sm" onClick={() => setShowHint(true)} disabled={status_ !== "solving"}>💡 تلميح</button>
            {status_ === "failed" && <span className="text-xs font-bold text-ink-soft" dir="ltr">الحل: {solutionText(puzzle)}</span>}
            <button className="btn btn-quiet text-sm" onClick={() => loadPuzzle(puzzle)}>🔄 من الأول</button>
            <button className="btn btn-marker text-sm" onClick={nextPuzzle}>لغز التاني ▶</button>
          </div>

          {showHint && status_ === "solving" && (
            <p className="text-center text-sm text-ink">💡 {puzzle.hint}</p>
          )}
        </>
      )}
    </PageShell>
  );
}
