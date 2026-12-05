"use client";

import { useEffect, useRef, useState } from "react";
import { sqName, type GameState, type Piece } from "@/lib/games/chess/engine";
import { type BoardTheme, type PieceSet } from "@/lib/games/chess/boards";
import { PieceSvg } from "./PieceSvg";

/**
 * ♟️ BoardView — لوحة الشطرنج المشتركة (اللعب ضد الكمبيوتر + الأونلاين).
 *
 * السلاسة (بنمط chess.com):
 *   - القطع **SVG حقيقية** (PieceSvg) — حادة على أي شاشة وبألوان كل طقم،
 *     مش رموز Unicode اللي شكلها بيختلف بين الأجهزة.
 *   - القطعة المتحركة **بتزحلق** من مربعها لمربعها الجديد (Web Animations API
 *     — من غير أي CSS خارجي)، والأكل بتعمل "pop" على الآكل.
 *   - حركة القطع بطريقتين زي chess.com: **ضغطتين** (اختار القطعة → دوس
 *     المربع) أو **سحب** (شد القطعة وإفلتها على المربع — مع شبح القطعة
 *     بيلحق إيدك)، والاتنين بيستخدموا نفس onSquare فالقوانين واحدة.
 *   - مؤشرات النقلات الممكنة بنمط chess.com: **نقطة** في المربع الفاضي
 *     و**حلقة** حوالين القطعة اللي هتتاكل — وسهم أصفر لآخر نقلة
 *     + سهم أزرق لأفضل نقلة في المراجعة.
 *   - نفس عقد اللوحة الثابتة: مربعات 57/64px بألوان إبراز ثابتة.
 */

export type BoardLastMove = { from: number; to: number; capture: boolean } | null;

export type BoardViewProps = {
  state: GameState;
  theme: BoardTheme;
  pieceSet: PieceSet;
  showLegal?: boolean;
  coords?: boolean;
  flipped?: boolean;
  selected?: number | null;
  targetSet?: Set<number>;
  lastMove?: BoardLastMove;
  checkedKing?: number;
  onSquare?: (sq: number) => void;
  /** لون اللاعب لما يكون دوره — قطعه بس اللي بتاخد مؤشر التفاعل */
  myColor?: "w" | "b" | null;
  /** سهم «أفضل نقلة» — في مراجعة المباراة */
  bestArrow?: { from: number; to: number } | null;
  /** نقلة محضّرة مسبقًا (Premove) أثناء دور الخصم */
  premove?: { from: number; to: number } | null;
};

/** إحداثيات العرض (بعد قلب الرقعة) — col/row من 0..7 */
function displayPos(sq: number, flipped: boolean): { col: number; row: number } {
  const d = flipped ? 63 - sq : sq;
  return { col: d % 8, row: Math.floor(d / 8) };
}

/** مثلث رأس السهم — من نقطة بداية لنهاية مقصوصة */
function arrowHead(fx: number, fy: number, tx: number, ty: number): string {
  const dx = tx - fx, dy = ty - fy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const px = -uy, py = ux; // عمودي
  const headLen = 0.3, headHalf = 0.17;
  const bx = tx - ux * headLen, by = ty - uy * headLen;
  return `${tx},${ty} ${bx + px * headHalf},${by + py * headHalf} ${bx - px * headHalf},${by - py * headHalf}`;
}

/** القطعة — بتزحلق لو دي وجهتها الجديدة، وبتعمل pop لو أكلت */
function AnimatedPiece({ piece, pieceSet, slide, capture }: {
  piece: Piece;
  pieceSet: PieceSet;
  slide: { dx: number; dy: number } | null;
  capture: boolean;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const key = slide ? `${slide.dx}:${slide.dy}` : "static";

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      if (slide) {
        el.animate(
          [
            { transform: `translate(${slide.dx * 100}%, ${slide.dy * 100}%)` },
            { transform: "translate(0, 0)" },
          ],
          { duration: 170, easing: "ease-out" },
        );
      } else if (capture) {
        el.animate(
          [{ transform: "scale(1.35)" }, { transform: "scale(1)" }],
          { duration: 180, easing: "ease-out" },
        );
      }
    } catch {
      /* WAAPI غير متاح — القطعة بتظهر ثابتة */
    }
    // key بيغير مع كل نقلة جديدة لنفس المربع — عشان الأنيميشن يعيد
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, capture]);

  return (
    <span
      ref={ref}
      className="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <span className="pointer-events-none block h-[78%] w-[78%]">
        <PieceSvg piece={piece} set={pieceSet} />
      </span>
    </span>
  );
}

export default function BoardView({
  state, theme, pieceSet,
  showLegal = true, coords = true, flipped = false,
  selected = null, targetSet, lastMove, checkedKing = -1,
  onSquare, myColor = null, bestArrow = null, premove = null,
}: BoardViewProps) {
  const targets = targetSet ?? new Set<number>();

  // السحب — شد القطعة وإفلتها (بنمط chess.com) من غير وميض في الضغطة العادية ومن غير زحلقة مكررة بعد الإفلات
  const [dragSq, setDragSq] = useState<number | null>(null);
  const [dragHoverSq, setDragHoverSq] = useState<number | null>(null);
  const [dragSize, setDragSize] = useState(57);
  const dragRef = useRef<{ from: number; x: number; y: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const skipSlideRef = useRef<{ from: number; to: number } | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    skipSlideRef.current = null;
  }, [lastMove]);

  const moveGhost = (x: number, y: number) => {
    ghostRef.current?.style.setProperty("transform", `translate(${x}px, ${y}px) translate(-50%, -50%)`);
  };

  /** المربع اللي تحت المؤشر — بإحداثيات العرض (بيقبل القلب) */
  const squareFromPoint = (x: number, y: number): number | null => {
    const el = boardRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const col = Math.floor(((x - r.left) / r.width) * 8);
    const row = Math.floor(((y - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const i = row * 8 + col;
    return flipped ? 63 - i : i;
  };

  const onPiecePointerDown = (e: React.PointerEvent<HTMLButtonElement>, sq: number) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const piece = state.board[sq];
    // لو قطعة مش بتاعتي أو عرض بس → الضغطة العادية (onClick) تتعامل مع الأكل أو الاختيار
    if (!onSquare || !piece || (myColor && piece.c !== myColor)) return;
    dragRef.current = { from: sq, x: e.clientX, y: e.clientY, moved: false };
    const rect = boardRef.current?.getBoundingClientRect();
    if (rect?.width) setDragSize(rect.width / 8);
    // تحديد القطعة فوراً عند الضغط (chess.com feel) ومنع إعادة التحديد في onClick
    suppressClickRef.current = true;
    onSquare(sq);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* مش مدعوم */ }
  };

  const onDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    if (!active) return;
    if (!active.moved) {
      if (Math.hypot(e.clientX - active.x, e.clientY - active.y) < 5) return;
      active.moved = true;
      setDragSq(active.from);
    }
    moveGhost(e.clientX, e.clientY);
    const hover = squareFromPoint(e.clientX, e.clientY);
    setDragHoverSq(hover);
  };

  const onDragEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    dragRef.current = null;
    setDragSq(null);
    setDragHoverSq(null);
    if (!active) return;
    if (!active.moved) return;
    const to = squareFromPoint(e.clientX, e.clientY);
    // إفلات على نقلة قانونية = تنفيذها بدون زحلقة مكررة · غير كده القطعة بترجع مكانها محددة
    if (to !== null && to !== active.from && targets.has(to)) {
      skipSlideRef.current = { from: active.from, to };
      onSquare?.(to);
    }
  };

  const handleSquareClick = (sq: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onSquare?.(sq);
  };

  // الأسهم — بالعرض (display) مش بإحداثيات اللوحة الخام
  const arrows: { fx: number; fy: number; tx: number; ty: number; color: string; width: number; opacity: number }[] = [];
  if (lastMove) {
    const f = displayPos(lastMove.from, flipped);
    const t = displayPos(lastMove.to, flipped);
    arrows.push({ fx: f.col + 0.5, fy: f.row + 0.5, tx: t.col + 0.5, ty: t.row + 0.5, color: "#eab308", width: 0.14, opacity: 0.9 });
  }
  if (bestArrow) {
    const f = displayPos(bestArrow.from, flipped);
    const t = displayPos(bestArrow.to, flipped);
    arrows.push({ fx: f.col + 0.5, fy: f.row + 0.5, tx: t.col + 0.5, ty: t.row + 0.5, color: "#2563eb", width: 0.14, opacity: 0.95 });
  }
  // النقلات الممكنة بنمط chess.com: نقط وحلقات على المربعات نفسها (مش أسهم)

  const lastRow = 7;

  return (
    <div className="w-full max-w-[512px]">
      <div className="overflow-hidden rounded-xl border-4 shadow-lg" style={{ borderColor: theme.frame }}>
        <div ref={boardRef} className="relative">
          <div className="grid grid-cols-8 select-none">
            {Array.from({ length: 64 }, (_, i) => {
              const sq = flipped ? 63 - i : i;
              const piece = state.board[sq] as Piece | null;
              const r = Math.floor(sq / 8), f = sq % 8;
              const dRow = Math.floor(i / 8), dCol = i % 8;
              const dark = (r + f) % 2 === 1;
              const isTarget = showLegal && targets.has(sq);
              const capture = isTarget && piece !== null;
              const isSel = selected === sq;
              const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
              const isCheck = checkedKing === sq;
              const isDest = lastMove?.to === sq;
              // اتجاه الزحلقة — من مربع البداية لمربع الوصول (بإحداثيات العرض)، وتتوقف إذا كانت النقلة بالإفلات المباشر
              let slide: { dx: number; dy: number } | null = null;
              const draggedHere =
                skipSlideRef.current !== null &&
                lastMove != null &&
                skipSlideRef.current.from === lastMove.from &&
                skipSlideRef.current.to === lastMove.to;
              if (isDest && lastMove && !draggedHere) {
                const fd = displayPos(lastMove.from, flipped);
                const td = displayPos(lastMove.to, flipped);
                slide = { dx: fd.col - td.col, dy: fd.row - td.row };
              }
              const isDragHover = dragSq !== null && dragHoverSq === sq && targets.has(sq);
              const isPremove = premove !== null && (premove.from === sq || premove.to === sq);
              const mine = Boolean(piece && onSquare && myColor === piece.c);
              return (
                <button
                  key={i}
                  onClick={() => handleSquareClick(sq)}
                  onPointerDown={(e) => onPiecePointerDown(e, sq)}
                  onPointerMove={onDragMove}
                  onPointerUp={onDragEnd}
                  onPointerCancel={onDragEnd}
                  className={`relative flex aspect-square w-full touch-none items-center justify-center transition-[background-color,box-shadow] duration-100 ${isLast ? "!bg-[#f2e394]" : ""} ${isSel ? "shadow-[inset_0_0_0_3px_var(--color-marker,#eab308)]" : ""} ${isDragHover ? "ring-4 ring-inset ring-white/80 brightness-110" : ""} ${
                    mine ? "cursor-pointer hover:brightness-110" : "cursor-default"
                  }`}
                  style={{ backgroundColor: dark ? theme.dark : theme.light }}
                  aria-label={`${sqName(sq)}${piece ? ` ${piece.c === "w" ? "أبيض" : "أسود"}` : ""}`}
                >
                  {piece && dragSq !== sq && (
                    <AnimatedPiece
                      key={`${sq}-${piece.c}${piece.t}-${isDest ? `m${lastMove?.from}` : ""}`}
                      piece={piece}
                      pieceSet={pieceSet}
                      slide={slide}
                      capture={Boolean(isDest && lastMove?.capture)}
                    />
                  )}
                  {/* نقلة فاضية → نقطة (chess.com style) */}
                  {isTarget && !capture && (
                    <span className="pointer-events-none absolute left-1/2 top-1/2 z-10 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#3f6212]/45 sm:h-5 sm:w-5" />
                  )}
                  {/* أكل → حلقة حوالين القطعة اللي هتتاكل */}
                  {capture && (
                    <span className="pointer-events-none absolute inset-1 z-10 rounded-full ring-[3px] ring-inset ring-[#a04b38]/70" />
                  )}
                  {isCheck && (
                    <span className="pointer-events-none absolute inset-0 rounded-full bg-red-600/40 ring-2 ring-inset ring-red-600/80" />
                  )}
                  {isPremove && (
                    <span className="pointer-events-none absolute inset-0 bg-red-500/30 ring-2 ring-inset ring-red-500/75" />
                  )}
                  {coords && dCol === 0 && <span className="pointer-events-none absolute left-0.5 top-0 z-10 text-[10px] font-bold text-ink/45">{8 - r}</span>}
                  {coords && dRow === lastRow && <span className="pointer-events-none absolute bottom-0 right-1 z-10 text-[10px] font-bold text-ink/45">{"abcdefgh"[f]}</span>}
                </button>
              );
            })}
          </div>

          {/* الأسهم — فوق الرقعة، من غير أي تفاعل */}
          {arrows.length > 0 && (
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 8 8" aria-hidden="true">
              {arrows.map((a, i) => (
                <g key={i} opacity={a.opacity}>
                  <line
                    x1={a.fx} y1={a.fy}
                    x2={a.tx - (a.tx - a.fx) * 0.18} y2={a.ty - (a.ty - a.fy) * 0.18}
                    stroke={a.color} strokeWidth={a.width} strokeLinecap="round"
                  />
                  <polygon points={arrowHead(a.fx, a.fy, a.tx, a.ty)} fill={a.color} />
                </g>
              ))}
            </svg>
          )}

          {/* شبح القطعة أثناء السحب — بيلحق المؤشر بحجم المربع الحقيقي */}
          {dragSq !== null && state.board[dragSq] && (
            <div
              ref={ghostRef}
              className="pointer-events-none fixed left-0 top-0 z-50 flex items-center justify-center drop-shadow-xl"
              style={{ width: dragSize, height: dragSize }}
              aria-hidden="true"
            >
              <span className="block h-[86%] w-[86%]">
                <PieceSvg piece={state.board[dragSq]} set={pieceSet} />
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
