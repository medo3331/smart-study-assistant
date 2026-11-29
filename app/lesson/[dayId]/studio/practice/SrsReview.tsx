"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cardKey, dueCardKeys, readSrsState, reviewCard, SRS_BOXES, SRS_INTERVAL_DAYS, type SrsState } from "@/lib/lesson/srs";
import type { LessonFlashcard } from "@/lib/lesson/flashcards";

/* ==========================================================================
   SrsReview — المراجعة المتباعدة (Leitner) لكروت الدرس:
   بتعرض الكروت **المستحقة النهاردة بس**، والتقييم (عرفتها/معرفتهاش) بيحرّك
   الصندوق (٥ صناديق — الفترات ١/٣/٧/١٦/٣٥ يوم) وبيتخزن في
   `lesson_content.srs` (action: srs_review — نفس الراوت، «ولّد مرة وخزّن»).
   ========================================================================== */

/** وصف الصندوق — الطالب يشوف تقدمه. */
function boxLabel(box: number): string {
  if (box >= SRS_BOXES) return "الصندوق الخامس — مراجعات بعيدة";
  return `الصندوق ${box} — المراجعة الجاية بعد ${SRS_INTERVAL_DAYS[box - 1]} يوم`;
}

export default function SrsReview({ dayId }: { dayId: string }) {
  const [cards, setCards] = useState<LessonFlashcard[]>([]);
  const [srs, setSrs] = useState<SrsState>({ cards: {}, updatedAt: null });
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/lesson-content?dayId=${encodeURIComponent(dayId)}`);
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (res.ok && data?.ok) {
          setCards(Array.isArray(data.flashcards) ? (data.flashcards as LessonFlashcard[]) : []);
          if (data.srs && typeof data.srs === "object") setSrs(readSrsState(data.srs));
        }
      } catch {
        /* best-effort */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dayId]);

  const cardKeys = useMemo(() => cards.map((card) => cardKey(card.front)), [cards]);
  const dueKeys = useMemo(() => dueCardKeys(cardKeys, srs, new Date()), [cardKeys, srs]);

  const currentIndex = useMemo(() => {
    if (dueKeys.length === 0) return -1;
    // نعرض الكارت اللي مفتاحه أول مستحق — الثبات عبر الرندر.
    return cards.findIndex((card) => cardKey(card.front) === dueKeys[0]);
  }, [cards, dueKeys]);

  const rate = useCallback(
    async (known: boolean) => {
      if (currentIndex < 0) return;
      const card = cards[currentIndex];
      const key = cardKey(card.front);
      setSavingKey(key);
      setError(null);
      // التحديث محلي فوري — الحفظ في الداتابيز بعده (فشله ما يوقفش المراجعة).
      const next = reviewCard(srs, key, known, new Date().toISOString());
      setSrs(next);
      setRevealed(false);
      try {
        const response = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, action: "srs_review", key, known }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok) {
          throw new Error(data?.error?.message || "حفظ تقدم المراجعة فشل — التقدم ده للجلسة دي بس.");
        }
        if (data.srs && typeof data.srs === "object") setSrs(readSrsState(data.srs));
      } catch (err) {
        setError(err instanceof Error ? err.message : "حفظ تقدم المراجعة فشل.");
      } finally {
        setSavingKey(null);
      }
    },
    [cards, currentIndex, dayId, srs]
  );

  const doneToday = Math.max(0, cardKeys.filter((key) => srs.cards[key]).length - dueKeys.length);

  return (
    <div className="sheet-card p-5 sm:p-6 space-y-3" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <p className="eyebrow eyebrow-flush mb-1">مراجعة متباعدة</p>
          <h2 className="h3">كروت النهاردة بس</h2>
        </div>
        {cards.length > 0 && (
          <span className="tag tag-quiet ms-auto">
            مستحق: {dueKeys.length} · اتراجعوا النهاردة: {doneToday} · الإجمالي: {cards.length}
          </span>
        )}
      </div>

      {loading ? (
        <p className="text-[11.5px] text-ink-soft">بيفحص الكروت المستحقة…</p>
      ) : cards.length === 0 ? (
        <p className="text-[11.5px] text-ink-soft leading-relaxed">
          مفيش كروت لسه — جهّز الفلاش كاردز من تاب «الكروت» الأول.
        </p>
      ) : dueKeys.length === 0 ? (
        <p className="text-[11.5px] text-ink-soft leading-relaxed">
          مفيش كروت مستحقة النهاردة — كله في موعده. 🎉
        </p>
      ) : currentIndex >= 0 ? (
        (() => {
          const card = cards[currentIndex];
          const key = cardKey(card.front);
          const entry = srs.cards[key];
          return (
            <div className="space-y-3">
              <div className="rounded-xl border border-rule bg-paper p-4 space-y-2">
                {entry && <span className="tag tag-quiet inline-block">{boxLabel(entry.box)}</span>}
                <p className="text-[13px] font-bold text-ink leading-relaxed">{card.front}</p>
                {revealed ? (
                  <p className="text-[12.5px] text-ink-soft leading-relaxed border-t border-rule pt-2">{card.back}</p>
                ) : (
                  <button onClick={() => setRevealed(true)} className="btn btn-quiet text-xs px-3 py-1.5">
                    اعرض الإجابة
                  </button>
                )}
              </div>
              {revealed && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void rate(false)}
                    disabled={savingKey === key}
                    className="btn btn-quiet text-xs px-3.5 py-2 flex-1"
                  >
                    😅 معرفتهاش — ترجع غدًا
                  </button>
                  <button
                    onClick={() => void rate(true)}
                    disabled={savingKey === key}
                    className="btn btn-marker text-xs px-3.5 py-2 flex-1"
                  >
                    ✅ عرفتها — تتقدم
                  </button>
                </div>
              )}
              {error && <p className="text-[11.5px] text-ink-soft">{error}</p>}
            </div>
          );
        })()
      ) : null}
    </div>
  );
}
