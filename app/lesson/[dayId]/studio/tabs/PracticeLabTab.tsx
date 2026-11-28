"use client";

import { useState } from "react";
import LessonQuiz from "../practice/LessonQuiz";
import FlashcardsPractice from "../practice/FlashcardsPractice";
import SrsReview from "../practice/SrsReview";

/**
 * تاب Practice Lab (P5 + SRS) — تبويبان داخليان:
 *   «الكروت» — فلاش كاردز الدرس (من الشرح المخزّن) + LessonQuiz
 *             (المنقول حرفيًا من page.tsx في P1-1): الاختبار بوابة الإكمال الوحيدة.
 *   «المراجعة» — المراجعة المتباعدة (Leitner): الكروت المستحقة النهاردة بس.
 */
type PracticeSubTab = "cards" | "review";

export default function PracticeLabTab({
  dayId,
  topic,
  subject,
  description,
  xpReward,
  isCompleted,
  onComplete,
  nextDayId,
  dayNumber,
  onCelebrationToggle,
}: {
  dayId: string;
  topic: string;
  subject: string;
  description: string;
  xpReward: number;
  isCompleted: boolean;
  onComplete: () => void;
  nextDayId: string | null;
  dayNumber: number;
  onCelebrationToggle?: (open: boolean) => void;
}) {
  const [subTab, setSubTab] = useState<PracticeSubTab>("cards");

  return (
    <div dir="rtl" className="space-y-5">
      <div className="flex items-center gap-1 bg-paper border border-rule p-1 rounded-[var(--r-sm)] w-fit">
        {(
          [
            { id: "cards" as const, label: "🃏 الكروت والاختبار" },
            { id: "review" as const, label: "🔁 مراجعة متباعدة" },
          ]
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSubTab(tab.id)}
            aria-pressed={subTab === tab.id}
            className={`text-[11.5px] font-bold px-3 py-1.5 rounded-[6px] transition ${
              subTab === tab.id ? "bg-ink text-paper-2" : "text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === "cards" ? (
        <>
          <FlashcardsPractice dayId={dayId} topic={topic} />
          <LessonQuiz
            dayId={dayId}
            topic={topic}
            subject={subject}
            description={description}
            xpReward={xpReward}
            isCompleted={isCompleted}
            onComplete={onComplete}
            nextDayId={nextDayId}
            dayNumber={dayNumber}
            onCelebrationToggle={onCelebrationToggle}
          />
        </>
      ) : (
        <SrsReview dayId={dayId} />
      )}
    </div>
  );
}
