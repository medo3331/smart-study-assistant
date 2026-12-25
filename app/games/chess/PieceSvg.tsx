"use client";

/**
 * ♟️ PieceSvg — قطع شطرنج Vector حقيقية (بنمط المنصات العالمية chess.com/lichess).
 *
 * بدل رموز Unicode (♔♞) اللي شكلها بيختلف من جهاز لجهاز ومش باينة كويس،
 * القطع هنا مرسومة SVG بمسارات أصلية لـ Magic Chess — بتطلع حادة على أي
 * شاشة وبدقة DPR، ولونها بيتغير حسب الطقم (كلاسيك/مينيمال/نيون/فرعوني)
 * عبر pieceColorsFor في boards.ts.
 */

import type { Piece } from "@/lib/games/chess/engine";
import { pieceColorsFor, type PieceSet } from "@/lib/games/chess/boards";

type StrokeProps = {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeLinejoin: "round";
  strokeLinecap: "round";
};

/** مسارات القطع الستة — viewBox 45×45 (نفس شبكة القطع القياسية) */
const PIECE_SHAPES: Record<Piece["t"], (s: StrokeProps, stroke: string) => React.ReactNode> = {
  // الملك — صليب + تاج
  k: (s) => (
    <>
      <path d="M21,4.5 h3 v3.4 h3.3 v3 h-3.3 v3.6 h-3 v-3.6 h-3.3 v-3 H21 Z" {...s} />
      <path d="M14,28 C10.2,22.5 11.6,15.4 16.6,13.6 C19.4,12.6 21,14 22.5,15.8 C24,14 25.6,12.6 28.4,13.6 C33.4,15.4 34.8,22.5 31,28 Z" {...s} />
      <rect x="14" y="27" width="17" height="2.6" {...s} />
      <path d="M15.5,29.6 L29.5,29.6 L32.5,37.2 L12.5,37.2 Z" {...s} />
      <rect x="11.5" y="37.2" width="22" height="4.6" rx="2" {...s} />
    </>
  ),
  // الملكة — ٣ كرات تاج + تاج مسنن
  q: (s) => (
    <>
      <circle cx="9.5" cy="13" r="2.2" {...s} />
      <circle cx="22.5" cy="8" r="2.4" {...s} />
      <circle cx="35.5" cy="13" r="2.2" {...s} />
      <path d="M9.8,14.5 L14,27.5 L31,27.5 L35.2,14.5 L27.6,19.5 L22.5,10.8 L17.4,19.5 Z" {...s} />
      <rect x="14" y="27" width="17" height="2.6" {...s} />
      <path d="M15.5,29.6 L29.5,29.6 L32.5,37.2 L12.5,37.2 Z" {...s} />
      <rect x="11.5" y="37.2" width="22" height="4.6" rx="2" {...s} />
    </>
  ),
  // الرخ — شرفات القلعة
  r: (s) => (
    <>
      <path d="M12,9 h4.6 v3.4 h3.8 V9 h4.2 v3.4 h3.8 V9 H33 v7.4 H12 Z" {...s} />
      <path d="M14.4,16.4 L13.4,32 L31.6,32 L30.6,16.4 Z" {...s} />
      <rect x="12.8" y="31.6" width="19.4" height="3" {...s} />
      <rect x="11.5" y="34.6" width="22" height="7" rx="2" {...s} />
    </>
  ),
  // الفيل — مقلمة بشق مائل وكره فوق
  b: (s, stroke) => (
    <>
      <circle cx="22.5" cy="7.6" r="2.3" {...s} />
      <path d="M22.5,9.8 C28.4,13.2 30,19.2 27.6,25 L17.4,25 C15,19.2 16.6,13.2 22.5,9.8 Z" {...s} />
      <line x1="22.8" y1="13.4" x2="26.2" y2="19.8" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
      <ellipse cx="22.5" cy="26.6" rx="6.6" ry="2.3" {...s} />
      <path d="M17.5,28.4 L27.5,28.4 L30.8,37.2 L14.2,37.2 Z" {...s} />
      <rect x="12.5" y="37.2" width="20" height="4.6" rx="2" {...s} />
    </>
  ),
  // الحصان — رأس حصان بودان ولجام (بيرجع يمين)
  n: (s, stroke) => (
    <>
      <path d="M13.8,39 C13.8,30.5 15,25.5 18.6,20.8 C15.6,21 13.6,23.6 11.7,23.6 C9.8,23.6 8.8,21.9 9.8,19.9 L13.6,12.6 C15.6,9.2 18.6,7.2 22,7.2 C23.3,7.2 24.4,7.5 25.3,8.2 L26.3,5.8 L27.6,8.6 C31.6,10.7 33.6,15.2 33.6,20.6 C33.6,28.4 31.2,32.4 31.2,39 Z" {...s} />
      <circle cx="19.8" cy="13.6" r="1.3" fill={stroke} stroke="none" />
      <rect x="11" y="38" width="23" height="3.8" rx="1.8" {...s} />
    </>
  ),
  // البيدق — كرة + ياقة + جسم مخروطي
  p: (s) => (
    <>
      <circle cx="22.5" cy="13.4" r="4.6" {...s} />
      <ellipse cx="22.5" cy="20.4" rx="6.3" ry="2.4" {...s} />
      <path d="M18,22 L27,22 L30.2,37.2 L14.8,37.2 Z" {...s} />
      <rect x="12.8" y="37.2" width="19.4" height="4.6" rx="2" {...s} />
    </>
  ),
};

export function PieceSvg({ piece, set, size, className = "" }: {
  piece: Piece;
  set: PieceSet;
  /** لو مش متحددة → 100% من حجم الحاوية */
  size?: number;
  className?: string;
}) {
  const colors = pieceColorsFor(set, piece.c);
  const strokeProps: StrokeProps = {
    fill: colors.fill,
    stroke: colors.stroke,
    strokeWidth: colors.strokeWidth ?? 1.5,
    strokeLinejoin: "round",
    strokeLinecap: "round",
  };
  return (
    <svg
      viewBox="0 0 45 45"
      width={size ?? "100%"}
      height={size ?? "100%"}
      className={className}
      style={colors.glow ? { filter: `drop-shadow(0 0 5px ${colors.glow})` } : undefined}
      aria-hidden="true"
    >
      {PIECE_SHAPES[piece.t](strokeProps, colors.stroke)}
    </svg>
  );
}
