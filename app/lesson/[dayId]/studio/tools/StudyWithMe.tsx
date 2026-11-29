"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  coveredGoalSections,
  formatClock,
  readStudySession,
  startStudySession,
  studySessionKey,
  tickStudySession,
  type StudySession,
} from "@/lib/lesson/study-session";
import { useLessonStudio } from "../LessonStudioProvider";

/* ==========================================================================
   StudyWithMe — ⏱️ جلسة مذاكرة (Pomodoro مبسط 25/5 أو حر):
   • هدف الجلسة: أقسام محددة من outline الدرس (checkboxes)
   • عدّاد مذاكرة فعلية — بيزيد بس لما التاب ظاهر (document.visibilityState)
   • الحالة في localStorage (`lesson-study-session:<dayId>`) — بدون سيرفر
   • ملخص نهاية الجلسة: دقائق التركيز + بومودوروهات + الأقسام المغطاة
   Pill عائم أثناء الجلسة — يفتح/يطفى اللوحة، والعدّال شغّال بره اللوحة.
   ========================================================================== */

export default function StudyWithMe() {
  const { lesson, outline, currentSectionId, studySessionNonce } = useLessonStudio();
  // استرجاع جلسة شغّالة من localStorage عند أول رندر (lazy init — بدون effect).
  const [session, setSession] = useState<StudySession | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = localStorage.getItem(studySessionKey(lesson.dayId));
      return raw ? readStudySession(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  });
  const [panelOpen, setPanelOpen] = useState(false);
  const [pomodoroOn, setPomodoroOn] = useState(true);
  const [goalDraft, setGoalDraft] = useState<string[]>([]);
  const [summary, setSummary] = useState<{ minutes: number; rounds: number; covered: number } | null>(null);
  // الأقسام اللي الطالب كان «واقف عليها» أثناء الجلسة — للملخص.
  const visitedRef = useRef<Set<string>>(new Set());
  const sessionRef = useRef<StudySession | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // 🧰 طلب فتح الجلسة من «أدوات المذاكرة» (studySessionNonce) ⇒ افتح اللوحة —
  //    تتبّع الـ nonce بتعديل أثناء الرندر (نفس نمط examModeNonce المعتمد).
  const [lastSessionNonce, setLastSessionNonce] = useState(studySessionNonce);
  if (studySessionNonce !== lastSessionNonce) {
    setLastSessionNonce(studySessionNonce);
    if (studySessionNonce > 0) setPanelOpen(true);
  }

  // تتبّع القسم الحالي أثناء الجلسة (بعد التطبيع — نفس معرّفات outline).
  useEffect(() => {
    if (session && currentSectionId) visitedRef.current.add(currentSectionId);
  }, [session, currentSectionId]);

  // حفظ الجلسة — مع كل tick (ثانية) ⇒ localStorage رخيص ومحلي.
  useEffect(() => {
    if (!session) return;
    try {
      localStorage.setItem(studySessionKey(lesson.dayId), JSON.stringify(session));
    } catch {
      /* تجاهل */
    }
  }, [session, lesson.dayId]);

  // ⏱️ النبضة: ثانية كل ثانية — العدّ الفعلي بيتقرر في tickStudySession (نقّي).
  useEffect(() => {
    if (!session) return;
    const interval = setInterval(() => {
      const current = sessionRef.current;
      if (!current) return;
      const visible = typeof document !== "undefined" && document.visibilityState === "visible";
      const { session: next } = tickStudySession(current, { visible });
      setSession(next);
    }, 1000);
    return () => clearInterval(interval);
  }, [session !== null]); // eslint-disable-line react-hooks/exhaustive-deps -- إعادة الربط عند بدء/إنهاء الجلسة بس.

  const startSession = () => {
    visitedRef.current = new Set(currentSectionId ? [currentSectionId] : []);
    setSummary(null);
    setSession(startStudySession(goalDraft, pomodoroOn));
    setPanelOpen(false);
  };

  const endSession = useCallback(() => {
    const current = sessionRef.current;
    if (current) {
      setSummary({
        minutes: Math.round(current.focusSeconds / 60),
        rounds: current.completedFocusRounds,
        covered: coveredGoalSections(current, visitedRef.current).length,
      });
    }
    setSession(null);
    try {
      localStorage.removeItem(studySessionKey(lesson.dayId));
    } catch {
      /* تجاهل */
    }
  }, [lesson.dayId]);

  // مفيش جلسة ومفيش ملخص ومفيش outline ⇒ المكوّن مخفي تمامًا (صفر UI ضجيج).
  if (!session && !summary && outline.length === 0 && !panelOpen) return null;

  const inFocus = session?.phase !== "break";
  const remaining = session?.phaseRemaining ?? null;

  return (
    <>
      {/* 🟢 Pill عائم أثناء الجلسة — الضغطة بتفتح/تطفي اللوحة */}
      {session && (
        <button
          onClick={() => setPanelOpen((v) => !v)}
          className={`fixed bottom-24 left-4 z-[60] inline-flex items-center gap-2 rounded-full px-4 h-11 text-xs font-bold shadow-[0_8px_24px_rgba(0,0,0,0.2)] transition ${
            inFocus
              ? "bg-[var(--accent)] text-[var(--on-marker)]"
              : "bg-emerald-500 text-white"
          }`}
          title="جلسة المذاكرة — دوس للتفاصيل"
        >
          ⏱ {remaining != null ? formatClock(remaining) : formatClock(session.focusSeconds)}
          <span aria-hidden>·</span>
          <span className="tnum">{session.completedFocusRounds}🍅</span>
        </button>
      )}

      {/* اللوحة — عائمة فوق المحتوى */}
      {(panelOpen || summary) && (
        <div
          className="fixed bottom-36 left-4 z-[60] w-80 max-w-[90vw] rounded-2xl border border-[var(--border)] bg-[var(--card-primary)] p-4 space-y-3 shadow-[0_16px_48px_rgba(0,0,0,0.25)]"
          dir="rtl"
          role="dialog"
          aria-label="جلسة المذاكرة"
        >
          <div className="flex items-center justify-between">
            <p className="eyebrow eyebrow-flush mb-0">⏱️ جلسة مذاكرة</p>
            <button onClick={() => { setPanelOpen(false); setSummary(null); }} aria-label="إخفاء" className="text-ink-soft hover:text-ink text-xs px-1.5">
              ✕
            </button>
          </div>

          {summary ? (
            <div className="space-y-2">
              <p className="text-[12.5px] font-bold text-ink">ملخص الجلسة</p>
              <ul className="text-[12px] text-ink leading-relaxed space-y-1">
                <li>⏳ وقت مذاكرة فعلي: <span className="font-bold tnum">{summary.minutes}</span> دقيقة</li>
                <li>🍅 جلسات تركيز مكتملة: <span className="font-bold tnum">{summary.rounds}</span></li>
                <li>📚 أقسام هدفك اللي غطّيتها: <span className="font-bold tnum">{summary.covered}</span> من <span className="tnum">{session?.goal.length ?? summary.covered}</span></li>
              </ul>
              <button onClick={() => setSummary(null)} className="btn btn-quiet text-xs px-3 py-2 w-full">
                جلسة جديدة
              </button>
            </div>
          ) : session ? (
            <div className="space-y-2.5">
              <p className="text-[12px] text-ink leading-relaxed">
                {inFocus ? "طور تركيز — التاب لازم يكون ظاهر عشان العدّ يكمل." : "طور راحة — قوم اتحرّك شوية ☕"}
              </p>
              <p className="text-[11.5px] text-ink-soft tnum">
                مذاكرة فعلية: {formatClock(session.focusSeconds)} · بومودوروهات: {session.completedFocusRounds}
              </p>
              <p className="text-[11.5px] text-ink-soft">هدف الجلسة: {session.goal.length} قسم — تتبّعهم من الـ Navigator 🧭</p>
              <button onClick={endSession} className="btn btn-quiet text-xs px-3 py-2 w-full">
                إنهاء الجلسة وعرض الملخص
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className="flex items-center gap-2 text-[12px] text-ink cursor-pointer">
                <input type="checkbox" checked={pomodoroOn} onChange={(e) => setPomodoroOn(e.target.checked)} className="accent-[var(--accent)]" />
                بومودورو (25 دقيقة تركيز / 5 راحة)
              </label>
              <div className="space-y-1">
                <p className="text-[11px] font-bold text-ink-soft">هدف الجلسة (اختياري):</p>
                <div className="max-h-32 overflow-y-auto space-y-1">
                  {outline.map((section) => (
                    <label key={section.id} className="flex items-center gap-2 text-[11.5px] text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={goalDraft.includes(section.id)}
                        onChange={(e) =>
                          setGoalDraft((prev) => (e.target.checked ? [...prev, section.id] : prev.filter((id) => id !== section.id)))
                        }
                        className="accent-[var(--accent)] shrink-0"
                      />
                      <span className="truncate">{section.heading}</span>
                    </label>
                  ))}
                </div>
              </div>
              <button onClick={startSession} className="btn btn-marker text-xs px-3.5 py-2 w-full">
                ابدأ الجلسة
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
