"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { recordGamePlay } from "@/lib/games/recent";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  N, type Cell, type PieceShape,
  canPlace, anyMove, placeAndClear, randomShape, emptyGrid,
} from "@/lib/games/blocks";

/**
 * 🧱 Magic Blocks — لعبة ترتيب وتفجير بلوكات (بنمط 1010!).
 *
 * شبكة 10×10 — بتسحب القطع من الصينية (٣ قطع في المرة) وتحطها في أي
 * مكان فاضي، أي صف أو عمود بيتكمل بيتفجر، وكل تفجير متتالي = Combo.
 *
 * - سحب بالإصبع والماوس (Pointer Events) — القطعة بتعيش تحت إصبعك
 *   بإزاحة مريحة فوق الشبكة عشان تشوف مكانها بالظبط.
 * - Ghost شفاف يظهر مكان القطعة: أخضر = صالحة، أحمر = ممنوعة.
 * - Game Over محسوب بدقة: مفيش قطعة من المتبقي ليها مكان صالح.
 * - النتيجة بتتسجل مرة واحدة عبر arcade_submit_score('blocks') —
 *   XP سيرفري (الواجهة ماتبعتش XP) + أفضل نتيجة محفوظة محليًا.
 */

/* ------------------------------------------------------------------ */
/* الصفحة                                                              */
/* ------------------------------------------------------------------ */

type SubmitResult = { xp: number; level: number; best: number; is_record: boolean; coins: number; achievements: string[]; message: string };

const CELL = 34; // px للعرض
const COLORS = ["#7c3aed", "#ec4899", "#f59e0b", "#10b981", "#3b82f6", "#ef4444", "#14b8a6"];
const BEST_KEY = "magic-blocks-best";

export default function BlocksPage() {
  const { supabase, session } = useAuthUser();
  const [grid, setGrid] = useState<Cell[][]>(emptyGrid);
  const [tray, setTray] = useState<(PieceShape | null)[]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [phase, setPhase] = useState<"ready" | "playing" | "over">("ready");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [best, setBest] = useState(0);
  const [flash, setFlash] = useState<{ rows: number[]; cols: number[] } | null>(null);
  const submitted = useRef(false);

  // سحب — قطعة + موضع مؤشر + خلية هدف محسوبة
  const [drag, setDrag] = useState<{ idx: number; shape: PieceShape; x: number; y: number; target: { r: number; c: number } | null } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating best score from localStorage after mount — intentional external-store sync (SSR-safe)
    try { setBest(Number(localStorage.getItem(BEST_KEY) ?? "0") || 0); } catch { /* ignore */ }
  }, []);

  const refillTray = useCallback(() => {
    setTray([randomShape(), randomShape(), randomShape()]);
  }, []);

  const start = useCallback(() => {
    submitted.current = false;
    recordGamePlay("blocks");
    setResult(null);
    setScore(0); setCombo(0); setFlash(null);
    setGrid(emptyGrid());
    refillTray();
    setPhase("playing");
  }, [refillTray]);

  // تسجيل النتيجة — مرة واحدة
  const finish = useCallback(async (finalScore: number) => {
    if (submitted.current) return;
    submitted.current = true;
    setPhase("over");
    try {
      const prevBest = Number(localStorage.getItem(BEST_KEY) ?? "0") || 0;
      if (finalScore > prevBest) {
        localStorage.setItem(BEST_KEY, String(finalScore));
        setBest(finalScore);
      }
    } catch { /* ignore */ }
    if (!supabase || session.status !== "ready") return;
    const { data, error } = await supabase.rpc("arcade_submit_score", {
      p_game: "blocks", p_score: finalScore, p_won: false,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error) setNote(error.message);
    else if (row) setResult(row as SubmitResult);
  }, [supabase, session.status]);

  // منطق وضع القطعة — من الدروب (قرارات مباشرة بدون stale closures)
  const drop = useCallback((idx: number, r: number, c: number) => {
    const shape = tray[idx];
    if (!shape || !canPlace(grid, shape, r, c)) { setDrag(null); return; }

    const { grid: next, clearedRows, clearedCols, clearedLines, gained } = placeAndClear(grid, shape, r, c);
    const newCombo = clearedLines > 0 ? combo + 1 : 0;
    const newScore = score + gained + (clearedLines > 0 ? newCombo * 20 : 0);

    if (clearedLines > 0) {
      setFlash({ rows: clearedRows, cols: clearedCols });
      setTimeout(() => setFlash(null), 350);
    }
    setCombo(newCombo);
    setScore(newScore);

    const nextTray = tray.slice();
    nextTray[idx] = null;
    if (nextTray.every((s) => s === null)) {
      // الصينية خلصت → قطع جديدة — أو Game Over لو مفيش أي مكان
      const fresh = [randomShape(), randomShape(), randomShape()];
      if (anyMove(next, fresh)) setTray(fresh);
      else { setTray(nextTray); setGrid(next); void finish(newScore); return; }
    } else {
      setTray(nextTray);
      if (!anyMove(next, nextTray)) { setGrid(next); void finish(newScore); return; }
    }
    setGrid(next);
    setDrag(null);
  }, [grid, tray, combo, score, finish]);

  // تتبع المؤشر أثناء السحب — الهدف بيتحسب بإزاحة مريحة (القطعة فوق إصبعك)
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!drag) return;
    const board = boardRef.current;
    if (!board) return;
    const rect = board.getBoundingClientRect();
    const scale = rect.width / (N * CELL);
    // إزاحة −3 خلايا عموديًا: القطعة تظهر فوق إصبعك مش تحته
    const c = Math.floor((e.clientX - rect.left) / (CELL * scale) - drag.shape.w / 2 + 0.5);
    const r = Math.floor((e.clientY - rect.top) / (CELL * scale) - 3 - (drag.shape.h - 1) / 2 + 0.5);
    const target = r >= -1 && r <= N && c >= -1 && c <= N ? { r: Math.max(0, Math.min(N - 1, r)), c: Math.max(0, Math.min(N - 1, c)) } : null;
    setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, target } : d));
  }, [drag]);

  const validTarget = drag?.target && drag.shape && canPlace(grid, drag.shape, drag.target.r, drag.target.c);

  return (
    <PageShell
      eyebrow="Magic Blocks"
      title="🧱 ماجِك بلوكس"
      lede="اسحب القطع وحطها في الشبكة — أي صف أو عمود بيتكمل بيتفجر! تفجيرات متتالية = كومبو أكبر."
      action={
        phase === "playing" ? (
          <span className="tag">⭐ {score.toLocaleString("en")} · 🔥 كومبو {combo} · 🏆 {best.toLocaleString("en")}</span>
        ) : (
          <button className="btn btn-marker text-sm" onClick={start}>{phase === "over" ? "جولة جديدة" : "ابدأ اللعب"}</button>
        )
      }
    >
      {note && <p className="text-sm text-red-600">{note}</p>}

      <div className="mx-auto w-fit" onPointerMove={onPointerMove} onPointerUp={() => {
        if (drag?.target && validTarget) drop(drag.idx, drag.target.r, drag.target.c);
        else setDrag(null);
      }}>
        {/* الشبكة */}
        <div className="relative">
          <div
            ref={boardRef}
            className="grid select-none rounded-xl border-4 border-rule bg-paper-2/60 shadow-inner"
            style={{ gridTemplateColumns: `repeat(${N}, ${CELL}px)`, touchAction: "none" }}
            dir="ltr"
          >
            {grid.map((row, r) =>
              row.map((cell, c) => {
                // ghost = الخلية دي جزء من مكان القطعة المسحوبة
                const inGhost = Boolean(drag?.target && drag.shape.cells.some(([dr, dc]) => drag.target!.r + dr === r && drag.target!.c + dc === c));
                const flashCell = flash?.rows.includes(r) || flash?.cols.includes(c);
                return (
                  <div
                    key={`${r}-${c}`}
                    className="border border-rule/40 transition-colors duration-150"
                    style={{
                      width: CELL, height: CELL,
                      backgroundColor: inGhost ? (validTarget ? `${COLORS[drag!.shape.color]}66` : "#ef444455")
                        : cell ? COLORS[cell.color] : flashCell ? "#fde04766" : "transparent",
                      borderRadius: 6,
                    }}
                  >
                    {cell && <div className="m-1 h-[calc(100%-8px)] rounded-md bg-white/25" />}
                  </div>
                );
              }),
            )}
          </div>
        </div>

        {/* الصينية — ٣ قطع */}
        {phase === "playing" && (
          <div className="mt-4 flex items-center justify-center gap-4" dir="ltr">
            {tray.map((shape, idx) =>
              shape ? (
                <button
                  key={idx}
                  className="cursor-grab rounded-xl border-2 border-rule/50 bg-paper p-2 active:cursor-grabbing"
                  style={{ opacity: drag?.idx === idx ? 0.3 : 1, touchAction: "none" }}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                    setDrag({ idx, shape, x: e.clientX, y: e.clientY, target: null });
                  }}
                >
                  <div
                    className="grid gap-1"
                    style={{ gridTemplateColumns: `repeat(${shape.w}, 18px)` }}
                  >
                    {Array.from({ length: shape.h * shape.w }, (_, i) => {
                      const r = Math.floor(i / shape.w), c = i % shape.w;
                      const filled = shape.cells.some(([dr, dc]) => dr === r && dc === c);
                      return (
                        <div key={i} className="h-[18px] w-[18px] rounded" style={{ backgroundColor: filled ? COLORS[shape.color] : "transparent" }} />
                      );
                    })}
                  </div>
                </button>
              ) : (
                <div key={idx} className="h-16 w-16 rounded-xl border-2 border-dashed border-rule/40" />
              ),
            )}
          </div>
        )}

        {/* القطعة اللي بتتسحب — بتتبع إصبعك */}
        {drag && (
          <div
            className="pointer-events-none fixed z-50"
            style={{ left: drag.x, top: drag.y - CELL * 3, transform: "translate(-50%, 0)" }}
          >
            <div className="grid gap-1 opacity-90" style={{ gridTemplateColumns: `repeat(${drag.shape.w}, ${CELL}px)` }}>
              {Array.from({ length: drag.shape.h * drag.shape.w }, (_, i) => {
                const r = Math.floor(i / drag.shape.w), c = i % drag.shape.w;
                const filled = drag.shape.cells.some(([dr, dc]) => dr === r && dc === c);
                return (
                  <div key={i} className="rounded-md" style={{ width: CELL, height: CELL, backgroundColor: filled ? COLORS[drag.shape.color] : "transparent" }} />
                );
              })}
            </div>
          </div>
        )}

        {/* شاشات البداية والنهاية */}
        {phase !== "playing" && (
          <div className="mx-auto mt-4 max-w-md rounded-2xl border-2 border-rule bg-paper/85 p-6 text-center">
            {phase === "over" ? (
              <>
                <h2 className="h2 font-extrabold">🧱 خلصت الجولة!</h2>
                <p className="mt-1 text-lg font-bold text-marker">⭐ {score.toLocaleString("en")} {score >= best && score > 0 && "· 🎉 رقم قياسي!"}</p>
                {result && (
                  <p className="mt-2 text-sm">
                    <strong>+{result.xp} XP</strong> · مستوى {result.level}
                    {result.coins > 0 && <> · +{result.coins} 🪙</>}
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className="h2 font-extrabold">🧱 Magic Blocks</h2>
                <p className="mt-2 text-sm text-ink-soft">اسحب القطعة من الصينية وحطها في الشبكة — أي صف أو عمود كامل بيتفجر. لو مفيش مكان لأي قطعة، اللعبة بتخلص.</p>
                {best > 0 && <p className="mt-1 text-sm">🏆 أفضل نتيجة: {best.toLocaleString("en")}</p>}
              </>
            )}
            <button className="btn btn-marker mt-4" onClick={start}>{phase === "over" ? "جولة جديدة" : "ابدأ اللعب"}</button>
          </div>
        )}
      </div>
    </PageShell>
  );
}
