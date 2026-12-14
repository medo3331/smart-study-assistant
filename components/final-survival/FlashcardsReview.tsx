"use client";

/* ======================================================================
   🃏 مراجعة البطاقات — زنقة الفاينل
   ----------------------------------------------------------------------
   كل بطاقات المادة في تجربة واحدة: بطاقة بوجهين (سؤال → قلب → إجابة)،
   والطالب يفرّز بنفسه: «أعرفها ✓» أو «راجعها 🔁» — في آخر الجلسة تقرير
   صادق بالكرتين. الفرض على الجهاز فقط (client state) — مفيش ادعاء حفظ
   أو إتقان في القاعدة: الإتقان الحقيقي بيتقاس من اختبار الدرس.

   ملء الشاشة بلا تشتيت، أزرار كبيرة للموبايل، RTL بالكامل.
   ====================================================================== */

import { useMemo, useState } from "react";
import type { Flashcard } from "@/lib/ai/lecture-study";

export interface ReviewCard extends Flashcard {
  /** المحاضرة اللي البطاقة منها — لربط أولوية الضعف والرابط. */
  lectureId: string;
  lectureTitle: string;
  /** رابط مساحة الدرس — لو الطالب مش عارف الإجابة يروح يتعلمها. */
  lectureHref: string;
}

const shuffle = (cards: ReviewCard[]): ReviewCard[] => {
  const arr = [...cards];
  // Fisher–Yates — ترتيب عشوائي بسيط للتشويش، محلي بالكامل.
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

export function FlashcardsReview({
  cards,
  priorityLectures = [],
}: {
  cards: ReviewCard[];
  /** محاضرات ضعف الطالب (من أخطاء اختباراته) — بطاقاتها تيجي الأول. */
  priorityLectures?: string[];
}) {
  const priority = new Set(priorityLectures);
  /** خلط جوه مجموعتين: بطاقات الضعف الأول، والباقي بعدها. */
  const groupedShuffle = (source: ReviewCard[]): ReviewCard[] => [
    ...shuffle(source.filter((c) => priority.has(c.lectureId))),
    ...shuffle(source.filter((c) => !priority.has(c.lectureId))),
  ];

  const [deck, setDeck] = useState<ReviewCard[]>(() => groupedShuffle(cards));
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [known, setKnown] = useState<ReviewCard[]>([]);
  const [again, setAgain] = useState<ReviewCard[]>([]);
  const [finished, setFinished] = useState(false);

  const card = deck[index];
  const total = deck.length;
  const isPriority = card ? priority.has(card.lectureId) : false;

  const grade = (ok: boolean) => {
    if (!card) return;
    (ok ? setKnown : setAgain)((pile) => [...pile, card]);
    if (index + 1 >= total) {
      setFinished(true);
    } else {
      setIndex((i) => i + 1);
      setRevealed(false);
    }
  };

  const restart = (onlyAgain: boolean) => {
    setDeck(groupedShuffle(onlyAgain ? again : cards));
    setIndex(0);
    setRevealed(false);
    setKnown([]);
    setAgain([]);
    setFinished(false);
  };

  const pct = useMemo(
    () => (total > 0 && !finished ? Math.round((index / total) * 100) : 100),
    [index, total, finished]
  );

  if (cards.length === 0) return null;

  if (finished) {
    return (
      <div className="mx-auto max-w-md space-y-4" aria-label="نتيجة المراجعة">
        <div className="sheet-card p-6 text-center space-y-3">
          <p className="text-3xl" aria-hidden>🃏</p>
          <h2 className="font-display font-extrabold text-lg text-ink">خلصت المراجعة!</h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <p className="font-display font-extrabold text-2xl text-emerald-600 dark:text-emerald-400 ltr-num">{known.length}</p>
              <p className="mono mt-1 text-[11px] text-ink-soft">أعرفها ✓</p>
            </div>
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
              <p className="font-display font-extrabold text-2xl text-amber-600 dark:text-amber-400 ltr-num">{again.length}</p>
              <p className="mono mt-1 text-[11px] text-ink-soft">محتاجة مراجعة 🔁</p>
            </div>
          </div>
          {again.length > 0 ? (
            <p className="text-sm text-ink-soft leading-relaxed">
              البطاقات اللي وقفت عندها — الأفضل ترجع للشرح بتاعها قبل ما تحفظها: افتح مساحة الدرس من البطاقة نفسها.
            </p>
          ) : (
            <p className="text-sm text-emerald-600 dark:text-emerald-400 leading-relaxed font-bold">
              كل البطاقات ماشية — كمل مستوى المحاضرة الجاي في خريطة الرحلة 🚀
            </p>
          )}
          <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
            {again.length > 0 && (
              <button
                type="button"
                onClick={() => restart(true)}
                className="rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] hover:opacity-90 transition"
              >
                🔁 راجع اللي وقفت عنده ({again.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => restart(false)}
              className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:bg-paper-2"
            >
              من الأول بالكل
            </button>
          </div>
        </div>
        {again.length > 0 && (
          <ul className="m-0 list-none space-y-2 p-0">
            {again.map((c, i) => (
              <li key={i}>
                <a
                  href={c.lectureHref}
                  className="block rounded-xl border border-rule bg-paper-2 p-3 transition hover:border-rule-strong"
                >
                  <p className="truncate text-sm font-bold text-ink">{c.question}</p>
                  <p className="mono mt-0.5 text-[11px] text-ink-soft truncate">
                    {c.lectureTitle} — افتح الشرح ←
                  </p>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4" aria-label="بطاقات المراجعة">
      {/* شريط التقدم */}
      <div className="meter" role="progressbar" aria-valuenow={index + 1} aria-valuemin={0} aria-valuemax={total} aria-label="تقدم المراجعة">
        <div className="meter-fill bg-ink" style={{ width: `${pct}%` }} />
      </div>
      <p className="mono text-center text-[11px] text-ink-soft ltr-num">
        {index + 1} / {total} · ✓ {known.length} · 🔁 {again.length}
      </p>

      {/* البطاقة */}
      <div className="sheet-card min-h-56 p-6 flex flex-col items-center justify-center text-center gap-4">
        <p className={`mono text-[10px] truncate max-w-full ${isPriority ? "text-amber-600 dark:text-amber-400 font-bold" : "text-ink-soft"}`}>
          {isPriority ? "🎯 من نقاط ضعفك — " : ""}{card.lectureTitle}
        </p>
        <p className="font-display font-extrabold text-xl leading-relaxed text-ink">{card.question}</p>
        {revealed ? (
          <div className="space-y-3 w-full">
            <p className="rounded-xl border border-rule bg-paper-2 p-4 text-sm leading-relaxed text-ink">
              {card.answer}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => grade(true)}
                className="rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
              >
                ✓ أعرفها
              </button>
              <button
                type="button"
                onClick={() => grade(false)}
                className="rounded-xl bg-amber-500 px-4 py-3 text-sm font-bold text-white hover:bg-amber-400 transition-colors"
              >
                🔁 راجعها
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRevealed(true)}
            className="rounded-xl border border-rule px-8 py-3 text-sm font-bold text-ink transition hover:bg-paper-2"
            aria-expanded={false}
          >
            اقلب البطاقة
          </button>
        )}
      </div>

      {/* تخطي */}
      <button
        type="button"
        onClick={() => grade(false)}
        className="mx-auto block mono text-[11px] text-ink-soft hover:text-ink transition-colors"
      >
        مش عارفها — سجّلها للمراجعة
      </button>
    </div>
  );
}
