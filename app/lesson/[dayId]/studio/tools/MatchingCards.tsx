"use client";

import React, { useCallback, useMemo, useState } from "react";
import {
  buildMatchingBoard,
  isMatchCorrect,
  type MatchingBoard,
  type MatchingPair,
} from "@/lib/lesson/matching";

/* ==========================================================================
   🔗 Matching Cards — اربط المصطلح بالتعريف (المرحلة 3 — Magic Teaching Methods).
   الأزواج بتتولد مرة وتخزَّن (action: matching_cards — نفس نمط flashcards)
   واللعب ضغط مطابقة: اختار مصطلح ثم تعريفه — الصح يتقفل بالأخضر والغلط يرجع.
   ========================================================================== */

type Phase = "boot" | "ready" | "loading" | "error";

export default function MatchingCards({ dayId }: { dayId: string }) {
  const [phase, setPhase] = useState<Phase>("boot");
  const [pairs, setPairs] = useState<MatchingPair[]>([]);
  const [error, setError] = useState<string | null>(null);
  // اختيار الطالب: فهرس المصطلح + فهرس التعريف — والأزواج المتطابقة تتقفل.
  const [selectedLeft, setSelectedLeft] = useState<number | null>(null);
  const [matched, setMatched] = useState<Set<number>>(new Set());
  const [wrongFlash, setWrongFlash] = useState<number | null>(null);

  const board: MatchingBoard | null = useMemo(() => (pairs.length > 0 ? buildMatchingBoard(pairs) : null), [pairs]);

  const load = useCallback(
    async (force = false) => {
      setPhase("loading");
      setError(null);
      try {
        const res = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, action: "matching_cards", force }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok || !Array.isArray(data?.pairs) || data.pairs.length === 0) {
          throw new Error(data?.error?.message || "التوليد فشل — جرّب تاني.");
        }
        setPairs(data.pairs as MatchingPair[]);
        setMatched(new Set());
        setSelectedLeft(null);
        setPhase("ready");
      } catch (e) {
        setError(e instanceof Error ? e.message : "التوليد فشل — جرّب تاني.");
        setPhase("error");
      }
    },
    [dayId]
  );

  // أول فتح: قراءة المخزّن (ولّد مرة وخزّن) — من غير force — نفس نمط FlashcardsPractice.
  React.useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, action: "matching_cards", force: false }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok && Array.isArray(data?.pairs) && data.pairs.length > 0) {
          setPairs(data.pairs as MatchingPair[]);
          setPhase("ready");
          return;
        }
        setPhase("boot"); // مفيش مخزّن — زر التوليد هو الطريق
      } catch {
        setPhase("boot");
      }
    })();
  }, [dayId]);

  const pickRight = (rightIndex: number) => {
    if (selectedLeft === null || !board) return;
    if (isMatchCorrect(board, selectedLeft, rightIndex)) {
      const next = new Set(matched);
      next.add(selectedLeft);
      setMatched(next);
      setSelectedLeft(null);
    } else {
      setWrongFlash(rightIndex);
      setTimeout(() => setWrongFlash(null), 500);
    }
  };

  if (phase === "boot") {
    return (
      <div className="space-y-2" dir="rtl">
        <p className="text-[11.5px] text-ink-soft leading-relaxed">
          لسه متولّدتش — جهّز أزواج «مصطلح ↔ تعريف» من شرح الدرس المخزّن.
        </p>
        <button onClick={() => void load(true)} className="btn btn-marker text-xs px-4 py-2.5">
          🔗 جهّز الأزواج
        </button>
      </div>
    );
  }
  if (phase === "loading") {
    return <p className="text-[11.5px] text-ink-soft">بيجهّز الأزواج من شرح الدرس…</p>;
  }
  if (phase === "error") {
    return (
      <div className="space-y-2">
        <p className="text-[11.5px] text-ink-soft">{error}</p>
        <button onClick={() => void load(false)} className="btn btn-quiet text-[11px] px-2.5 py-1.5">
          جرّب تاني
        </button>
      </div>
    );
  }
  if (!board) return null;

  const solved = matched.size === board.left.length;

  return (
    <div className="space-y-2.5" dir="rtl">
      <div className="flex items-center gap-2">
        <span className="tag tag-quiet">من الشرح المخزّن — متولّد مرة وخزّن</span>
        <button
          onClick={() => void load(true)}
          className="btn btn-quiet text-[11px] px-2.5 py-1.5 ms-auto"
          title="توليد أزواج جديدة — القديمة بتتفوق لحد التوليد الجديد"
        >
          ♻️ أزواج جديدة
        </button>
      </div>

      {solved ? (
        <p className="text-[12.5px] font-bold text-ink">
          🎉 ربطت كل المصطلحات صح — ممكن تولّد أزواج جديدة وتمرح تاني.
        </p>
      ) : (
        <p className="text-[11.5px] text-ink-soft leading-relaxed">
          اختار مصطلحًا ثم اضغط تعريفه الصحيح ({matched.size}/{board.left.length} اتربطوا).
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {/* المصطلحات */}
        <ul className="space-y-1.5">
          {board.left.map((item, i) => (
            <li key={item.id}>
              <button
                onClick={() => !matched.has(i) && setSelectedLeft(selectedLeft === i ? null : i)}
                disabled={matched.has(i)}
                className={`w-full text-right text-[12px] px-3 py-2.5 min-h-[44px] rounded-[var(--r-sm)] border transition ${
                  matched.has(i)
                    ? "border-emerald-400/60 bg-emerald-500/10 text-ink-soft line-through"
                    : selectedLeft === i
                      ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] font-bold text-ink"
                      : "border-rule bg-paper text-ink hover:bg-paper-3"
                }`}
              >
                {item.text}
              </button>
            </li>
          ))}
        </ul>
        {/* التعريفات — مخلوطة */}
        <ul className="space-y-1.5">
          {board.right.map((item, i) => (
            <li key={item.id}>
              <button
                onClick={() => pickRight(i)}
                disabled={matched.has(board.solution.findIndex((s) => s === i))}
                className={`w-full text-right text-[12px] px-3 py-2.5 min-h-[44px] rounded-[var(--r-sm)] border transition ${
                  wrongFlash === i
                    ? "border-redpen bg-redpen/10 text-ink"
                    : matched.has(board.solution.findIndex((s) => s === i))
                      ? "border-emerald-400/60 bg-emerald-500/10 text-ink-soft"
                      : "border-rule bg-paper-2 text-ink hover:bg-paper-3"
                }`}
              >
                {item.text}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
