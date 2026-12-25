"use client";

import { useEffect, useRef, useState } from "react";

/* ============================================================================
   مشغّل كويز AI مشترك — الكويز + المؤقّت + النتيجة
   ----------------------------------------------------------------------------
   بتستخدمه AIDiagnosticFlow (تشخيص/محاكاة) و ProfessorStyleFlow (تدريب
   بنمط الدكتور): أسئلة بدون مفتاح، تصحيح سيرفري على /api/diagnostic/ai/submit،
   ونتيجة breakdown صادقة. المحاكاة بتيجي بمؤقّت، والباقي بدون وقت.
   ========================================================================== */

export interface QuizQuestion {
  id: string;
  question_number: number;
  question_text: string;
  options: string[];
}

export interface QuizResult {
  score: number;
  total: number;
  score_percentage: number;
  correct_count: number;
  wrong_count: number;
  timeExceeded?: boolean;
  breakdown: Array<{ question_id: string; selected_option_index: number; is_correct: boolean }>;
  /** 🔗 ربط التشخيص بالخطة — أسباب تعديل الخطة التلقائي (لو حصل). */
  plan_updated?: boolean;
  plan_reasons?: Array<{ topic: string; message: string }>;
}

type RunnerStage = "quiz" | "submitting" | "result";

export function AiQuizRunner({
  sessionId,
  questions,
  subject,
  isSim = false,
  durationSeconds = null,
  onReset,
}: {
  sessionId: string;
  questions: QuizQuestion[];
  subject: string;
  /** مؤقّت ليلة الامتحان — العد كلاينت والحقيقة سيرفر (timeExceeded). */
  isSim?: boolean;
  durationSeconds?: number | null;
  onReset: () => void;
}) {
  const [stage, setStage] = useState<RunnerStage>("quiz");
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [timeLeft, setTimeLeft] = useState<number | null>(
    isSim && typeof durationSeconds === "number" ? durationSeconds : null
  );

  /* ⏱️ مؤقّت المحاكاة — إعادة الضبط عند البداية فقط. */
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (timeLeft === null) return;
    timerRef.current = setInterval(() => {
      setTimeLeft((t) => (t !== null && t > 0 ? t - 1 : 0));
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timeLeft === null]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(optionIndex: number) {
    const q = questions[current];
    if (!q) return;
    setAnswers((prev) => ({ ...prev, [q.id]: optionIndex }));
  }

  async function finish() {
    if (stage !== "quiz" && stage !== "submitting") return;
    const unanswered = questions.filter((q) => answers[q.id] === undefined);
    if (unanswered.length > 0) {
      setError(`لسه باقي ${unanswered.length} سؤال من غير إجابة.`);
      return;
    }
    setError(null);
    setStage("submitting");
    try {
      const res = await fetch("/api/diagnostic/ai/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          answers: questions.map((q) => ({
            question_id: q.id,
            selected_option_index: answers[q.id],
          })),
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; data?: QuizResult; error?: string }
        | null;
      if (!res.ok || !json?.success || !json.data) {
        setError(json?.error ?? "تعذر التصحيح — جرّب تاني.");
        setStage("quiz");
        return;
      }
      setResult(json.data);
      setStage("result");
    } catch {
      setError("تعذر الاتصال — جرّب تاني.");
      setStage("quiz");
    }
  }

  /* ── النتيجة ── */
  if (stage === "result" && result) {
    const percent = Math.round(result.score_percentage);
    const verdict =
      percent >= 80
        ? { icon: "🌟", text: "مستواك قوي — ركّز على المراجعة." }
        : percent >= 50
          ? { icon: "💪", text: "أساس موجود — ركّز على الأجزاء اللي غلطت فيها." }
          : { icon: "🧯", text: "محتاج تبدأ من الأساسيات — الخطة هتساعدك بالترتيب." };
    return (
      <div className="space-y-4">
        <div className="rounded-3xl border bg-white p-6 text-center shadow-sm dark:bg-transparent">
          <div className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-500/15 text-3xl">
            {verdict.icon}
          </div>
          <p className="mt-4 text-4xl font-extrabold ltr-num">
            {percent}%
            <span className="ms-3 text-base font-semibold opacity-60">
              ({result.score} من {result.total})
            </span>
          </p>
          <p className="mt-3 text-base leading-relaxed opacity-80">{verdict.text}</p>
          {result.timeExceeded && (
            <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
              ⏱️ سلّمت بعد انتهاء الوقت — النتيجة محسوبة زي ما هي، بلا أي خصم.
            </p>
          )}
        </div>

        {result.plan_updated && (result.plan_reasons?.length ?? 0) > 0 && (
          <div
            role="status"
            className="rounded-2xl border-2 border-emerald-500/50 bg-emerald-500/10 px-5 py-4 text-base"
          >
            <p className="font-bold text-emerald-700 dark:text-emerald-400">
              🔗 عدّلنا خطتك تلقائيًا بناءً على التشخيص
            </p>
            <ul className="mt-2 space-y-1.5">
              {result.plan_reasons!.map((r) => (
                <li key={r.topic} className="leading-relaxed opacity-90">
                  • {r.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        <ol className="space-y-1.5">
          {questions.map((q, i) => {
            const b = result.breakdown.find((x) => x.question_id === q.id);
            const ok = b?.is_correct ?? false;
            return (
              <li
                key={q.id}
                className={`rounded-2xl border px-5 py-3 text-base ${
                  ok ? "border-emerald-500/40" : "border-red-500/40 bg-red-500/5"
                }`}
              >
                <span className="me-2 text-lg">{ok ? "✅" : "❌"}</span>
                <span className="font-semibold">س{i + 1}.</span>{" "}
                {q.question_text.length > 80
                  ? `${q.question_text.slice(0, 80)}…`
                  : q.question_text}
              </li>
            );
          })}
        </ol>

        <button
          onClick={onReset}
          className="w-full rounded-xl border px-4 py-3 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10"
        >
          رحلة جديدة
        </button>
      </div>
    );
  }

  /* ── الكويز — سؤال وراء سؤال ── */
  const q = questions[current];
  const picked = q ? answers[q.id] : undefined;
  return (
    <div className="space-y-4">
      <div className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
        <div
          className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-teal-400 transition-all duration-300"
          style={{ width: `${Math.round(((current + 1) / questions.length) * 100)}%` }}
        />
      </div>
      <p className="text-xs font-semibold opacity-50">
        سؤال {current + 1} من {questions.length} · {subject}
        {isSim && timeLeft !== null && (
          <span
            className={`ms-2 rounded-full px-2 py-0.5 mono ltr-num ${
              timeLeft <= 60
                ? "bg-red-500/15 text-red-600 dark:text-red-400"
                : "bg-black/5 dark:bg-white/10 text-ink-soft"
            }`}
          >
            ⏱ {Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, "0")}
          </span>
        )}
      </p>

      {isSim && timeLeft === 0 && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-400">
          ⏱️ الوقت خلص — سلّم اللي معاك، النتيجة هتحسب زي ما هي.
        </p>
      )}

      {q && (
        <div className="rounded-3xl border bg-white p-7 shadow-sm sm:p-8 dark:bg-transparent">
          <p className="text-lg font-bold leading-relaxed sm:text-xl">{q.question_text}</p>
          <div className="mt-5 space-y-3">
            {q.options.map((opt, i) => (
              <button
                key={i}
                onClick={() => pick(i)}
                disabled={stage === "submitting"}
                className={`block w-full rounded-2xl border-2 px-5 py-4 text-start text-base font-semibold transition ${
                  picked === i
                    ? "border-emerald-500 bg-emerald-500/10 shadow-sm"
                    : "border-rule hover:border-emerald-500/50 hover:bg-black/5 dark:hover:bg-white/10"
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        {current > 0 && (
          <button
            onClick={() => setCurrent((c) => c - 1)}
            disabled={stage === "submitting"}
            className="rounded-xl border px-5 py-3.5 text-sm font-bold transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
          >
            السؤال اللي فات
          </button>
        )}
        {current < questions.length - 1 ? (
          <button
            onClick={() => setCurrent((c) => c + 1)}
            className="flex-1 rounded-xl bg-emerald-600 px-6 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-emerald-700 sm:flex-none sm:px-10"
          >
            التالي
          </button>
        ) : (
          <button
            onClick={() => void finish()}
            disabled={stage === "submitting"}
            className="flex-1 rounded-xl bg-emerald-600 px-6 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none sm:px-10"
          >
            {stage === "submitting" ? "بيصحّح…" : "سلّم وصحّح"}
          </button>
        )}
      </div>
    </div>
  );
}
