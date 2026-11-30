"use client";

import { useState } from "react";
import LessonQuiz from "../practice/LessonQuiz";
import FlashcardsPractice from "../practice/FlashcardsPractice";
import SrsReview from "../practice/SrsReview";
import ExamMode from "../practice/ExamMode";
import { useLessonStudio } from "../LessonStudioProvider";

/**
 * تاب Practice Lab (P5 + SRS + وضع الامتحان) — تبويبات داخلية:
 *   «الكروت» — كروت المراجعة للدرس (من الشرح المخزّن) + LessonQuiz
 *             (المنقول حرفيًا من page.tsx في P1-1): الاختبار بوابة الإكمال الوحيدة.
 *   «المراجعة» — المراجعة الذكية (Leitner): الكروت المستحقة النهاردة بس.
 *   «الامتحان» — 🎓 وضع الامتحان: exam_revision + نقاط الضعف + اختبار تجريبي (10 أسئلة بمؤقت).
 *              بيتفتح كمان من زر الـ Navigator (examModeNonce).
 */
type PracticeSubTab = "cards" | "review" | "exam";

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
  examHref,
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
  /** 🎓 امتحان خارجي (لو متاح) — زر هادئ جنب تابات الاختبار. */
  examHref?: string;
}) {
  const { examModeNonce } = useLessonStudio();
  const [subTab, setSubTab] = useState<PracticeSubTab>("cards");
  // 🎓 طلب وضع الامتحان من الـ Navigator — تتبّع الـ nonce بتعديل أثناء الرندر
  //    (النمط المعتمد من React للتعديل المشتق — بدون setState جوه effect).
  const [lastExamNonce, setLastExamNonce] = useState(examModeNonce);
  if (examModeNonce !== lastExamNonce) {
    setLastExamNonce(examModeNonce);
    if (examModeNonce > 0) setSubTab("exam");
  }

  return (
    <div dir="rtl" className="space-y-5">
      <div className="flex items-center gap-1 bg-paper border border-rule p-1 rounded-[var(--r-sm)] w-fit flex-wrap">
        {(
          [
            { id: "cards" as const, label: "🃏 كروت المراجعة" },
            { id: "review" as const, label: "🔁 مراجعة ذكية" },
            { id: "exam" as const, label: "🎓 وضع الامتحان" },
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
        {/* 🎓 امتحان خارجي — زر هادئ (لو متاح) — ميزة موجودة من قبل */}
        {examHref && (
          <a
            href={examHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11.5px] font-bold px-3 py-1.5 rounded-[6px] text-ink-soft hover:text-ink hover:bg-paper-3 transition ms-auto"
            title="امتحان خارجي على الدرس"
          >
            📝 امتحان خارجي ↗
          </a>
        )}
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
      ) : subTab === "review" ? (
        <SrsReview dayId={dayId} />
      ) : (
        <ExamMode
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
      )}
    </div>
  );
}
