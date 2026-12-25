"use client";

import type { Color, PieceType } from "@/lib/games/chess/engine";
import type { PieceSet } from "@/lib/games/chess/boards";
import { PieceSvg } from "./PieceSvg";

const PROMO_OPTIONS: { type: PieceType; label: string }[] = [
  { type: "q", label: "ملكة" },
  { type: "r", label: "رخ" },
  { type: "b", label: "فيل" },
  { type: "n", label: "حصان" },
];

export default function PromotionModal({
  color,
  pieceSet,
  onSelect,
  onCancel,
}: {
  color: Color;
  pieceSet: PieceSet;
  onSelect: (piece: PieceType) => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="اختيار قطعة الترقية"
      onClick={onCancel}
    >
      <div
        className="sheet-card w-full max-w-xs space-y-3 p-5 text-center shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="h4 font-extrabold">اختار قطعة الترقية 👑</h3>
        <div className="grid grid-cols-4 gap-2">
          {PROMO_OPTIONS.map((opt) => (
            <button
              key={opt.type}
              type="button"
              onClick={() => onSelect(opt.type)}
              className="flex flex-col items-center gap-1 rounded-xl border border-rule bg-paper-2/60 p-2.5 transition hover:border-marker hover:bg-marker/10"
            >
              <span className="h-10 w-10">
                <PieceSvg piece={{ t: opt.type, c: color }} set={pieceSet} />
              </span>
              <span className="text-xs font-bold">{opt.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-quiet w-full text-xs" onClick={onCancel}>
          إلغاء النقلة
        </button>
      </div>
    </div>
  );
}
