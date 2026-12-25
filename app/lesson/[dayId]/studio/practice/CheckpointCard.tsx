"use client";

import { useState } from "react";
import type { StoredCheckpoint } from "@/lib/lesson/checkpoints";

/* ==========================================================================
   CheckpointCard — سؤال تحقق اختياري بعد قسم من الشرح (مش بوابة إكمال):
   سؤال قصير + ٣ خيارات — الإجابة بتتسجل في الداتابيز (checkpoint_answer)
   والإجابات الغلط بتغذّي نقاط التحسين في الـ Navigator.
   ========================================================================== */

const OPTION_LETTERS = ["أ", "ب", "ج", "د"];

export default function CheckpointCard({
  dayId,
  checkpoint,
  onAnswered,
}: {
  dayId: string;
  checkpoint: StoredCheckpoint;
  /** بعد تسجيل الإجابة — الأب بيحدّث حالته (وتغذية نقاط الضعف). */
  onAnswered?: (updated: StoredCheckpoint) => void;
}) {
  const [busy, setBusy] = useState(false);
  // اختيار محلي قبل التأكيد — الإجابة بتتسجل بضغطة واحدة.
  const [chosen, setChosen] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(checkpoint.answer != null);

  const answeredIndex = checkpoint.answer ?? chosen;
  const isCorrect = revealed && answeredIndex === checkpoint.correctIndex;

  const answer = async (index: number) => {
    if (busy || revealed) return;
    setChosen(index);
    setBusy(true);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "checkpoint_answer", checkpointId: checkpoint.id, chosenIndex: index }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) setRevealed(true);
      // فشل التسجيل: نكشف الإجابة محليًا برضه — السؤال اختياري مش مسجّل درجة.
      else setRevealed(true);
      if (data?.checkpoints && Array.isArray(data.checkpoints)) {
        const updated = (data.checkpoints as StoredCheckpoint[]).find((cp) => cp.id === checkpoint.id);
        if (updated) onAnswered?.(updated);
      }
    } catch {
      setRevealed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-rule bg-paper-2 p-3 space-y-2" dir="rtl">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="tag tag-quiet">سؤال القسم — اختياري</span>
        {isCorrect && <span className="text-[11px] font-bold text-ink">✓ صح</span>}
        {revealed && !isCorrect && <span className="text-[11px] font-bold text-ink-soft">مش صح — راجع القسم</span>}
      </div>
      <p className="text-[12px] font-bold text-ink leading-relaxed">{checkpoint.question}</p>
      <div className="space-y-1.5">
        {checkpoint.options.map((option, i) => {
          const state = !revealed
            ? chosen === i
              ? "selected"
              : "idle"
            : i === checkpoint.correctIndex
              ? "correct"
              : answeredIndex === i
                ? "wrong"
                : "idle";
          return (
            <button
              key={i}
              onClick={() => void answer(i)}
              disabled={revealed || busy}
              aria-pressed={chosen === i}
              className={`w-full text-right text-[12px] px-3 py-1.5 rounded-[6px] border transition disabled:cursor-default ${
                state === "correct"
                  ? "border-ink bg-ink text-paper-2 font-bold"
                  : state === "wrong"
                    ? "border-rule bg-paper text-ink-soft line-through"
                    : state === "selected"
                      ? "border-ink bg-paper-3 text-ink"
                      : "border-rule bg-paper text-ink hover:bg-paper-3"
              }`}
            >
              <span className="mono me-1.5">{OPTION_LETTERS[i] ?? i + 1})</span>
              {option}
            </button>
          );
        })}
      </div>
      {revealed && checkpoint.hint && (
        <p className="text-[11px] text-ink-soft leading-relaxed">💡 {checkpoint.hint}</p>
      )}
    </div>
  );
}
