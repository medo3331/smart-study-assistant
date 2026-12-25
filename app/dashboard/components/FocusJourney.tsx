"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Flag, Timer } from "lucide-react";

/* ==========================================================================
   🎯 رحلة التركيز (Focus Journey) — وضع الطوارئ كرحلة مذاكرة كاملة

   الطالب بيحدد الهدف والوقت، وبعدها الشاشة كلها بتقفل على رحلته:
   مفيش خروج غير «أنجزت الهدف ✓» — حتى لما الوقت يخلص، التأكيد مطلوب.
   الجلسة بتتخزن في localStorage فبتكمل بعد التحديث أو قفل التبويب.
   مستقلة عن وضع التركيز القديم (magicly_focus_mode) — دي طبقة فوقه.
   ========================================================================== */

const JOURNEY_KEY = "magicly_focus_journey";
const START_EVENT = "focus-journey:start";

const DURATION_CHOICES = [25, 45, 60, 90] as const;

interface JourneyState {
  goal: string;
  /** توقيت الانتهاء بالمللي ثانية — عشان العدّ يستمر صح بعد التحديث */
  endsAt: number;
  durationMin: number;
}

function loadJourney(): JourneyState | null {
  try {
    const raw = localStorage.getItem(JOURNEY_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<JourneyState>;
    if (typeof d.goal !== "string" || !d.goal.trim()) return null;
    if (typeof d.endsAt !== "number" || !Number.isFinite(d.endsAt)) return null;
    if (typeof d.durationMin !== "number" || d.durationMin <= 0) return null;
    return { goal: d.goal, endsAt: d.endsAt, durationMin: d.durationMin };
  } catch {
    return null;
  }
}

function saveJourney(j: JourneyState) {
  try {
    localStorage.setItem(JOURNEY_KEY, JSON.stringify(j));
  } catch {}
}

function clearJourney() {
  try {
    localStorage.removeItem(JOURNEY_KEY);
  } catch {}
}

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** زرار تشغيل الرحلة — يتحط في أي مكان بالداشبورد */
export function FocusJourneyButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      className={className ?? "btn btn-secondary"}
      onClick={() => window.dispatchEvent(new CustomEvent(START_EVENT))}
    >
      🎯 وضع التركيز
    </button>
  );
}

export function FocusJourney() {
  const [journey, setJourney] = useState<JourneyState | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [goal, setGoal] = useState("");
  const [durationMin, setDurationMin] = useState<number>(45);
  const [customMin, setCustomMin] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const timerRef = useRef<number | null>(null);

  /* استرجاع الجلسة المعلّقة عند التحميل + الاستماع لحدث التشغيل */
  useEffect(() => {
    const restored = loadJourney();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- استرجاع جلسة معلّقة من localStorage مرة واحدة
    if (restored) setJourney(restored);

    const onStart = () => setShowSetup(true);
    window.addEventListener(START_EVENT, onStart);
    return () => window.removeEventListener(START_EVENT, onStart);
  }, []);

  /* العدّاد — بيتحدّث كل ثانية من endsAt مش من تراكم، فمفيش انحراف */
  useEffect(() => {
    if (!journey) return;
    const tick = () => {
      const left = Math.max(0, Math.round((journey.endsAt - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) setDone(true);
    };
    tick();
    timerRef.current = window.setInterval(tick, 1000);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, [journey]);

  const finish = useCallback(() => {
    clearJourney();
    setJourney(null);
    setDone(false);
    setShowSetup(false);
  }, []);

  const start = () => {
    const g = goal.trim();
    if (!g) {
      setError("اكتب هدفك الأول — إيه اللي عايز تخلصه؟");
      return;
    }
    const custom = parseInt(customMin, 10);
    const mins =
      durationMin === -1 ? (Number.isFinite(custom) && custom > 0 ? custom : 0) : durationMin;
    if (!mins) {
      setError("اختار وقت صحيح للجلسة.");
      return;
    }
    const j: JourneyState = {
      goal: g,
      endsAt: Date.now() + mins * 60_000,
      durationMin: mins,
    };
    saveJourney(j);
    setJourney(j);
    setDone(false);
    setShowSetup(false);
    setGoal("");
    setCustomMin("");
    setError("");
  };

  /* ====== الإعداد: الهدف + الوقت ====== */
  if (showSetup && !journey) {
    return (
      <div
        className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="إعداد رحلة التركيز"
      >
        <div className="w-full max-w-md rounded-[var(--r-md)] border border-rule bg-paper-2 p-6 space-y-5 shadow-xl">
          <div className="flex items-center gap-2">
            <span aria-hidden className="text-2xl">🎯</span>
            <h2 className="text-lg font-extrabold text-ink">رحلة مذاكرة جديدة</h2>
          </div>
          <p className="text-sm text-ink-soft leading-relaxed">
            حدّد هدفك ووقتك — الشاشة هتقفل على رحلتك لحد ما تحقق الهدف.
          </p>

          <div className="space-y-2">
            <label htmlFor="focus-goal" className="flex items-center gap-1.5 text-sm font-bold text-ink">
              <Flag size={14} aria-hidden /> هدفك
            </label>
            <input
              id="focus-goal"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="مثال: أخلّص فصل التفاضل وأحل 20 مسألة"
              className="w-full rounded-[var(--r-sm)] border border-rule bg-paper px-3 py-2.5 text-sm text-ink outline-none focus:border-rule-strong"
              maxLength={200}
              autoFocus
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="flex items-center gap-1.5 text-sm font-bold text-ink mb-2">
              <Timer size={14} aria-hidden /> وقت الجلسة
            </legend>
            <div className="grid grid-cols-4 gap-2">
              {DURATION_CHOICES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDurationMin(m)}
                  aria-pressed={durationMin === m}
                  className={`rounded-[var(--r-sm)] border px-2 py-2 text-sm font-bold tnum transition-colors ${
                    durationMin === m
                      ? "border-rule-strong bg-paper-3 text-ink"
                      : "border-rule bg-paper text-ink-soft hover:border-rule-strong"
                  }`}
                >
                  {m} د
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDurationMin(-1)}
                aria-pressed={durationMin === -1}
                className={`rounded-[var(--r-sm)] border px-3 py-2 text-xs font-bold transition-colors ${
                  durationMin === -1
                    ? "border-rule-strong bg-paper-3 text-ink"
                    : "border-rule bg-paper text-ink-soft hover:border-rule-strong"
                }`}
              >
                وقت مخصص
              </button>
              {durationMin === -1 && (
                <input
                  type="number"
                  min={1}
                  max={480}
                  value={customMin}
                  onChange={(e) => setCustomMin(e.target.value)}
                  placeholder="بالدقايق"
                  aria-label="الوقت المخصص بالدقايق"
                  className="w-24 rounded-[var(--r-sm)] border border-rule bg-paper px-2 py-2 text-sm text-ink tnum outline-none focus:border-rule-strong"
                />
              )}
            </div>
          </fieldset>

          {error ? <p className="text-xs text-red-500">{error}</p> : null}

          <div className="flex gap-2">
            <button type="button" onClick={start} className="btn btn-primary flex-1">
              ابدأ الرحلة
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSetup(false);
                setError("");
              }}
              className="btn btn-secondary"
            >
              إلغاء
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ====== الرحلة شغالة: أوفرلاي بيشيل الداشبورد بالكامل ====== */
  if (journey) {
    const finished = done || remaining === 0;
    return (
      <div
        className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-8 overflow-y-auto bg-paper-2 p-6 text-center"
        role="dialog"
        aria-modal="true"
        aria-label="رحلة التركيز"
      >
        <p className="text-sm font-bold text-ink-soft">🧠 رحلة التركيز — كل حاجة تانية متخفية</p>

        <div className="max-w-xl space-y-3">
          <p className="text-xs font-bold text-ink-soft">هدفك</p>
          <p className="text-2xl font-extrabold leading-relaxed text-ink">{journey.goal}</p>
        </div>

        <div
          className={`rounded-full border-4 px-10 py-6 tnum ${
            finished ? "border-emerald-500 text-emerald-600" : "border-rule-strong text-ink"
          }`}
          aria-live="polite"
        >
          <span className="text-5xl font-extrabold" style={{ fontVariantNumeric: "tabular-nums" }}>
            {finished ? "خلص الوقت ⏰" : fmt(remaining)}
          </span>
        </div>

        {!finished ? (
          <p className="text-sm text-ink-soft">
            الوقت بيلف لحد ما تحقق هدفك — مش هتقدر تسيب الرحلة غير لما تقول إنك خلصت.
          </p>
        ) : (
          <p className="text-sm text-ink-soft">
            الوقت خلص! لو هدفك لسه متحققش، كمّل — لو خلصت، أكّد تحت.
          </p>
        )}

        <button
          type="button"
          onClick={finish}
          className="btn btn-primary flex items-center gap-2 text-lg"
        >
          <CheckCircle2 size={20} aria-hidden /> أنجزت الهدف ✓
        </button>
      </div>
    );
  }

  return null;
}
