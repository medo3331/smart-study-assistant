"use client";

import { useEffect, useState } from "react";
import { CalendarClock, Loader2 } from "lucide-react";

/* ==========================================================================
   ⏳ كارت عداد الامتحان — الهدف قدام الطالب دايمًا

   بيقرأ /api/exam-countdown (امتحانات موثقة بس — مفيش اختراع مواعيد).
   بيتخفي لوحده لو مفيش امتحان قريب — مفيش زحمة على اللي ملوش موعد.
   ========================================================================== */

interface ExamCountdownData {
  examTitle: string;
  examDate: string;
  subjectName: string | null;
  daysRemaining: number;
  isToday: boolean;
  countdownState: "today" | "past" | "future";
}

export function ExamCountdownCard() {
  const [data, setData] = useState<ExamCountdownData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/exam-countdown", { cache: "no-store" })
      .then((res) => res.json())
      .then((json) => {
        if (cancelled) return;
        setData(json?.data ?? null);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* مفيش موعد أو فات — الكارت بيختفي (مفيش زحمة ولا قلق ببلاش) */
  if (!loading && !data) return null;

  const ar = (n: number) => n.toLocaleString("ar-EG");

  return (
    <div
      className="flex items-center gap-3 rounded-[var(--r-md)] border border-rule-strong bg-paper-3 px-4 py-3"
      role="status"
      aria-label="عداد الامتحان"
    >
      <span
        aria-hidden
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-paper border border-rule"
      >
        {loading ? (
          <Loader2 size={18} className="animate-spin text-ink-soft" />
        ) : (
          <CalendarClock size={18} className="text-ink-soft" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        {loading || !data ? (
          <p className="text-sm font-bold text-ink-soft m-0">بنقرر موعد امتحانك…</p>
        ) : data.isToday ? (
          <>
            <p className="text-sm font-black text-ink m-0">
              امتحانك النهاردة! {data.subjectName ? `— ${data.subjectName}` : ""} 🍀
            </p>
            <p className="text-[11px] text-ink-soft m-0 truncate">{data.examTitle}</p>
          </>
        ) : (
          <>
            <p className="text-sm font-black text-ink m-0">
              باقي{" "}
              <span className="font-display font-extrabold text-lg tnum ltr-num">
                {ar(data.daysRemaining)}
              </span>{" "}
              يوم على امتحان{data.subjectName ? ` ${data.subjectName}` : ""}
            </p>
            <p className="text-[11px] text-ink-soft m-0 truncate">{data.examTitle}</p>
          </>
        )}
      </div>
    </div>
  );
}
