"use client";

import { useEffect, useState } from "react";
import LessonQuiz from "./LessonQuiz";
import { SUMMARY_KIND_LABELS, type LessonSummaries } from "@/lib/lesson/summaries";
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
   ExamMode (P2-x — 🎓 وضع الامتحان) — مراجعة امتحانية من المحتوى المخزّن:
   • ملخص «مراجعة الامتحان» (exam_revision — مخزّن من P4، بدون توليد جديد)
   • نقاط التحسين من الاختبار + أسئلة الأقسام (نفس بيانات الـ Navigator)
   • اختبار تجريبي أطول (10 أسئلة عبر مولّد الاختبار الحالي) بمؤقت اختياري
     — من غير إكمال رسمي للدرس (practiceOnly).
   ========================================================================== */

/** مدة المؤقت الافتراضية للاختبار التجريبي (١٠ أسئلة): 15 دقيقة. */
export const EXAM_TIMER_SECONDS = 15 * 60;

export default function ExamMode({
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
  dayNumber?: number;
  onCelebrationToggle?: (open: boolean) => void;
}) {
  const [summaries, setSummaries] = useState<LessonSummaries | null>(null);
  const [weakPoints, setWeakPoints] = useState<string[]>([]);
  const [booting, setBooting] = useState(true);
  const [examStarted, setExamStarted] = useState(false);
  const [timerOn, setTimerOn] = useState(true);

  // المحتوى المخزّن: exam_revision + نقاط التحسين — قراءة واحدة (بدون AI).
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
            .select("summaries, checkpoints")
            .eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "")
            .eq("day_id", dayId)
            .maybeSingle(),
        ]);
        if (cancelled) return;
        const row = contentResult.data;
        if (row?.summaries && typeof row.summaries === "object") setSummaries(row.summaries as LessonSummaries);
        const quizWeak = extractWeakQuestions((attemptsResult.data ?? []) as unknown as QuizAttemptLite[], MAX_WEAK_POINTS);
        const cpItems = readCheckpoints(row?.checkpoints);
        const cpWeak = extractWeakFromCheckpoints(cpItems as unknown as CheckpointLite[], MAX_WEAK_POINTS);
        setWeakPoints(mergeWeakPoints([quizWeak, cpWeak], MAX_WEAK_POINTS));
      } catch {
        /* best-effort — الوضع يشتغل من غير نقاط */
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dayId]);

  return (
    <div dir="rtl" className="space-y-4">
      <div className="rounded-2xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-4 space-y-1.5">
        <p className="eyebrow eyebrow-flush mb-0">🎓 وضع الامتحان</p>
        <p className="text-[12px] text-ink leading-relaxed">
          مراجعة امتحانية مركّزة من محتوى الدرس المخزّن — ملخص «مراجعة الامتحان» + نقاط ضعفك + اختبار تجريبي أطول بمؤقت.
        </p>
      </div>

      {/* 📋 ملخص مراجعة الامتحان — من المخزّن (ولّد مرة في P4 — مفيش توليد هنا) */}
      <div className="sheet-card p-5 sm:p-6 space-y-2.5">
        <p className="eyebrow eyebrow-flush mb-0">مراجعة ليلة الامتحان</p>
        {booting ? (
          <p className="text-[12px] text-ink-soft">بيقرا المحتوى المخزّن…</p>
        ) : summaries?.exam_revision ? (
          <div className="text-[12.5px] text-ink leading-relaxed whitespace-pre-wrap">{summaries.exam_revision}</div>
        ) : (
          <p className="text-[11.5px] text-ink-soft leading-relaxed">
            ملخص «{SUMMARY_KIND_LABELS.exam_revision}» لسه متولّدش — جهّزه من تاب الشرح (زر «جهّز الملخصات») وهو هيظهر هنا.
          </p>
        )}
      </div>

      {/* 📉 نقاط التحسين — نفس بيانات الـ Navigator */}
      {weakPoints.length > 0 && !examStarted && (
        <div className="rounded-2xl border border-[color-mix(in_srgb,var(--redpen)_35%,transparent)] bg-[color-mix(in_srgb,var(--redpen)_6%,transparent)] p-3.5 space-y-1.5">
          <p className="eyebrow eyebrow-flush mb-0">ركّز على دول الأول</p>
          <ul className="space-y-1">
            {weakPoints.map((point, i) => (
              <li key={i} className="text-[11.5px] text-ink leading-relaxed flex gap-1.5">
                <span aria-hidden className="shrink-0">•</span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 🎯 الاختبار التجريبي الأطول — نفس مولّد الاختبار (count=10) بمؤقت اختياري */}
      {!examStarted ? (
        <div className="sheet-card p-5 sm:p-6 space-y-3">
          <p className="eyebrow eyebrow-flush mb-0">اختبار تجريبي</p>
          <label className="flex items-center gap-2 text-[12px] text-ink cursor-pointer">
            <input type="checkbox" checked={timerOn} onChange={(e) => setTimerOn(e.target.checked)} className="accent-[var(--accent)]" />
            مؤقت 15 دقيقة (تسليم تلقائي عند انتهاء الوقت)
          </label>
          <button onClick={() => setExamStarted(true)} className="btn btn-marker text-xs px-4 py-2.5">
            ابدأ الاختبار التجريبي (10 أسئلة)
          </button>
        </div>
      ) : (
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
          questionCount={10}
          timerSeconds={timerOn ? EXAM_TIMER_SECONDS : null}
          practiceOnly
        />
      )}
    </div>
  );
}
