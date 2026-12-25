"use client";

import { useEffect, useState } from "react";
import LessonQuiz from "./LessonQuiz";
import {
  extractWeakFromCheckpoints,
  extractWeakQuestions,
  mergeWeakPoints,
  MAX_WEAK_POINTS,
  type CheckpointLite,
  type QuizAttemptLite,
} from "@/lib/lesson/weaknesses";
import { readCheckpoints } from "@/lib/lesson/checkpoints";
import { createClient } from "@/lib/supabase/client";

/* ==========================================================================
   WeakPointsQuiz (المرحلة 3 — 🎯 اختبر نقاط ضعفي):
   قراءة نقاط الضعف الموجودة (lesson_quiz_attempts آخر 5 + lesson_content
   checkpoints — نفس بيانات الـ Navigator/ExamMode بدون AI إضافي) ثم كويز
   مركّز عليها عبر LessonQuiz (practiceOnly — مراجعة من غير إكمال رسمي).
   ========================================================================== */

export default function WeakPointsQuiz({
  dayId,
  topic,
  subject,
  description,
  xpReward,
  isCompleted,
  onComplete,
  nextDayId,
  dayNumber,
}: {
  dayId: string;
  topic: string;
  subject: string;
  description: string;
  xpReward: number;
  isCompleted: boolean;
  onComplete: () => void;
  nextDayId: string | null;
  dayNumber?: number;
}) {
  const [weakPoints, setWeakPoints] = useState<string[] | null>(null);
  const [started, setStarted] = useState(false);

  // قراءة واحدة best-effort — نفس منهجية ExamMode (بدون endpoint جديد).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const supabase = createClient();
        const [attemptsResult, contentResult] = await Promise.all([
          supabase
            .from("lesson_quiz_attempts")
            .select("questions, answers")
            .eq("day_id", dayId)
            .not("answers", "is", null)
            .order("created_at", { ascending: false })
            .limit(5),
          supabase
            .from("lesson_content")
            .select("checkpoints")
            .eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "")
            .eq("day_id", dayId)
            .maybeSingle(),
        ]);
        if (cancelled) return;
        const quizWeak = extractWeakQuestions((attemptsResult.data ?? []) as unknown as QuizAttemptLite[], MAX_WEAK_POINTS);
        const cpItems = readCheckpoints(contentResult.data?.checkpoints);
        const cpWeak = extractWeakFromCheckpoints(cpItems as unknown as CheckpointLite[], MAX_WEAK_POINTS);
        setWeakPoints(mergeWeakPoints([quizWeak, cpWeak], MAX_WEAK_POINTS));
      } catch {
        if (!cancelled) setWeakPoints([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dayId]);

  if (started && weakPoints && weakPoints.length > 0) {
    return (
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
        questionCount={6}
        practiceOnly
        focusWeakPoints={weakPoints}
      />
    );
  }

  return (
    <div className="sheet-card p-5 sm:p-6 space-y-3" dir="rtl">
      <p className="eyebrow eyebrow-flush mb-0">🎯 اختبر نقاط ضعفي</p>
      {weakPoints === null ? (
        <p className="text-[12px] text-ink-soft">بيقرا نتايجك السابقة…</p>
      ) : weakPoints.length === 0 ? (
        <p className="text-[12px] text-ink-soft leading-relaxed">
          مفيش نقاط ضعف مسجّلة لسه — جرّب الاختبار العادي أو وضع الامتحان الأول، وأول ما تغلط في حاجة هتلاقي كويز مخصوص ليها هنا.
        </p>
      ) : (
        <>
          <ul className="space-y-1">
            {weakPoints.map((point, i) => (
              <li key={i} className="text-[11.5px] text-ink leading-relaxed flex gap-1.5">
                <span aria-hidden className="shrink-0">•</span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
          <button onClick={() => setStarted(true)} className="btn btn-marker text-xs px-4 py-2.5">
            ابدأ كويز مركّز على نقاطك دي (6 أسئلة)
          </button>
        </>
      )}
    </div>
  );
}
