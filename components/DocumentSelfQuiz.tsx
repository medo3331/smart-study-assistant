"use client";

/**
 * 📝 P5 — امتحان ذاتي من المستند داخل مستكشف الصفحات.
 *
 * «اختبر نفسك»: ولّد أسئلة من صفحات مستندك (كل سؤال بصفحة مصدر)،
 * جاوب، وصحّح فورًا — والإجابات الخاطئة تربطك بصفحة المراجعة نفسها.
 *
 * العقد:
 *   - التوليد من /api/documents/[id]/exam (كريدت واحد — نفس Credits الموحد).
 *   - التصحيح دالة نقية محليًا (gradeExamAnswers) — بلا AI ولا Credits.
 *   - صفحات المراجعة تقفز لمكانها في المستكشف عبر onJumpToPage.
 *   - RTL بالكامل.
 */

import { useState } from "react";

import {
  gradeExamAnswers,
  type ExamQuestion,
  type GradedQuestion,
} from "@/lib/ai/ingest/exam-from-document";

type ExamResponse = {
  ok: true;
  questions: ExamQuestion[];
  citation: { documentId: string; title: string };
};

const COUNT_OPTIONS = [5, 10, 15] as const;

export default function DocumentSelfQuiz({
  documentId,
  onJumpToPage,
}: {
  documentId: string;
  /** قفز لصفحة مراجعة في المستكشف الأب. */
  onJumpToPage: (page: number) => void;
}) {
  const [count, setCount] = useState<number>(10);
  const [questions, setQuestions] = useState<ExamQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Array<number | null> | null>(null);
  const [graded, setGraded] = useState<{
    results: GradedQuestion[];
    score: number;
    total: number;
    reviewPages: number[];
  } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGenerate() {
    if (isGenerating) return;
    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/exam`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count }),
      });
      const data = (await res.json().catch(() => null)) as
        | ExamResponse
        | { error?: { message?: string } }
        | null;
      if (!res.ok || !data || !("questions" in data)) {
        setError(
          data && "error" in data && data.error?.message
            ? data.error.message
            : "تعذّر توليد الامتحان حاليًا.",
        );
        return;
      }
      setQuestions(data.questions);
      setAnswers(new Array(data.questions.length).fill(null));
      setGraded(null);
    } catch {
      setError("تعذّر الاتصال. جرّب تاني.");
    } finally {
      setIsGenerating(false);
    }
  }

  function setAnswer(index: number, value: number) {
    setAnswers((prev) => {
      if (!prev) return prev;
      const next = [...prev];
      next[index] = value;
      return next;
    });
  }

  function handleSubmit() {
    if (!questions || !answers) return;
    setGraded(gradeExamAnswers(questions, answers));
  }

  const answeredCount =
    answers?.filter((a) => a !== null).length ?? 0;

  return (
    <div className="space-y-3 rounded-[var(--r-sm)] border border-rule bg-paper p-4">
      <p className="eyebrow eyebrow-flush">اختبر نفسك — من صفحات مستندك</p>

      {!questions && (
        <>
          <p className="text-xs text-ink-soft">
            ولّد امتحانًا من محاضرك — كل سؤال مرتبط بصفحة مصدره، والخطأ يوصلك
            لصفحة المراجعة. (كريدت واحد للتوليد — التصحيح مجاني)
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            {COUNT_OPTIONS.map((c) => (
              <button
                key={c}
                onClick={() => setCount(c)}
                className={`btn text-xs transition-colors ${count === c ? "btn-marker" : "btn-quiet"}`}
              >
                <span className="ltr-num">{c}</span> أسئلة
              </button>
            ))}
            <button
              onClick={() => void handleGenerate()}
              disabled={isGenerating}
              className="btn btn-marker text-sm disabled:opacity-40"
            >
              {isGenerating ? "بيجهّز الامتحان…" : "ابدأ الامتحان"}
            </button>
          </div>
        </>
      )}

      {error && <p className="text-xs text-redpen">{error}</p>}

      {questions && answers && !graded && (
        <>
          <p className="text-xs text-ink-soft">
            جاوب على الأسئلة — ممكن تراجع قبل التسليم.
          </p>
          <ol className="space-y-4">
            {questions.map((q, qi) => (
              <li key={q.id} className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-ink leading-7">
                    <span className="ltr-num">{qi + 1}</span>. {q.text}
                    {q.origin === "extracted" && (
                      <span className="tag mr-2 align-middle text-emerald-600 dark:text-emerald-400">
                        من المحاضرة
                      </span>
                    )}
                  </p>
                  <button
                    onClick={() => onJumpToPage(q.sourcePages[0])}
                    className="btn btn-quiet text-xs px-2 py-1 shrink-0"
                    title="اذهب لصفحة المصدر"
                  >
                    صفحة <span className="ltr-num">{q.sourcePages[0]}</span>
                  </button>
                </div>
                <div className="space-y-1.5">
                  {q.type === "mcq" && q.options
                    ? q.options.map((opt, oi) => (
                        <label
                          key={oi}
                          className={`flex items-center gap-2 rounded-[var(--r-sm)] border p-2 text-sm cursor-pointer transition-colors ${
                            answers[qi] === oi
                              ? "border-emerald-500 bg-emerald-500/5"
                              : "border-rule bg-paper"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${q.id}`}
                            checked={answers[qi] === oi}
                            onChange={() => setAnswer(qi, oi)}
                            className="accent-emerald-600"
                          />
                          <span className="text-ink">{opt}</span>
                        </label>
                      ))
                    : (
                      <div className="flex gap-2">
                        {[0, 1].map((v) => (
                          <button
                            key={v}
                            onClick={() => setAnswer(qi, v)}
                            className={`btn text-xs transition-colors ${
                              answers[qi] === v ? "btn-marker" : "btn-quiet"
                            }`}
                          >
                            {v === 0 ? "صح ✓" : "خطأ ✗"}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              </li>
            ))}
          </ol>
          <div className="flex items-center gap-3 flex-wrap border-t border-rule pt-3">
            <button
              onClick={handleSubmit}
              disabled={answeredCount === 0}
              className="btn btn-marker text-sm disabled:opacity-40"
            >
              سلّم وصحّح
            </button>
            <span className="text-xs text-ink-soft">
              جاوبت على <span className="ltr-num">{answeredCount}</span> من{" "}
              <span className="ltr-num">{questions.length}</span>
            </span>
          </div>
        </>
      )}

      {graded && questions && (
        <>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm font-semibold text-ink">
              نتيجتك:{" "}
              <span className="ltr-num">
                {graded.score} / {graded.total}
              </span>
              <span className="text-xs font-bold text-ink-soft ltr-num">
                {" "}
                ({Math.round((graded.score / Math.max(1, graded.total)) * 100)}%)
              </span>
            </p>
            <button
              onClick={() => {
                setQuestions(null);
                setAnswers(null);
                setGraded(null);
              }}
              className="btn btn-quiet text-xs"
            >
              امتحان جديد
            </button>
          </div>
          {/* 🎯 تحليل الأداء — رسالة حسب النسبة مش مجرد رقم */}
          {(() => {
            const pct = Math.round((graded.score / Math.max(1, graded.total)) * 100);
            const [emoji, verdict] =
              pct >= 85
                ? ["🏆", "أداء ممتاز — المصدر ده تحت السيطرة. كمّل للمادة اللي بعدها."]
                : pct >= 60
                  ? ["💪", "كويس — بس في نقاط محتاجة تثبيت. راجع الصفحات المطلوبة وكرر."]
                  : ["🔍", "محتاج مراجعة — افتح صفحات المراجعة، وافهم الغلطة قبل ما تعيد."];
            return (
              <p className="text-xs text-ink-soft leading-relaxed">
                {emoji} {verdict}
              </p>
            );
          })()}

          {graded.reviewPages.length > 0 && (
            <div className="rounded-[var(--r-sm)] border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40">
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">
                راجع الصفحات دي قبل ما تعيد المحاولة:
              </p>
              <div className="flex gap-2 flex-wrap">
                {graded.reviewPages.map((p) => (
                  <button
                    key={p}
                    onClick={() => onJumpToPage(p)}
                    className="tag ltr-num hover:bg-amber-200 dark:hover:bg-amber-900 cursor-pointer"
                  >
                    صفحة {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          <ol className="space-y-2">
            {questions.map((q, qi) => {
              const r = graded.results[qi];
              return (
                <li
                  key={q.id}
                  className={`rounded-[var(--r-sm)] border p-2.5 text-sm ${
                    r.correct
                      ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30"
                      : "border-redpen/40 bg-redpen/5"
                  }`}
                >
                  <p className="text-ink leading-6">
                    {r.correct ? "✓" : "✗"} {q.text}
                  </p>
                  {!r.correct && (
                    <p className="text-xs text-ink-soft mt-1">
                      إجابتك:{" "}
                      {q.type === "mcq" && q.options
                        ? r.givenAnswer !== null
                          ? q.options[r.givenAnswer]
                          : "بلا إجابة"
                        : r.givenAnswer === 0
                          ? "صح"
                          : r.givenAnswer === 1
                            ? "خطأ"
                            : "بلا إجابة"}{" "}
                      — الصحيح:{" "}
                      {q.type === "mcq" && q.options
                        ? q.options[r.correctAnswer]
                        : r.correctAnswer === 0
                          ? "صح"
                          : "خطأ"}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
