"use client";

/**
 * 📝 P5 — امتحان ذاتي / فلاش كارد من المستند داخل مستكشف الصفحات.
 *
 * «اختبر نفسك»: ولّد أسئلة من صفحات مستندك (كل سؤال بصفحة source)،
 * جاوب، وصحّح فورًا — والإجابات الخاطئة تربطك بصفحة المراجعة.
 *
 * الميزة الجديدة: فلاش كارد (Flashcard Mode) —Shown question on front، answer on back
 * بتصميم كبير وشكل مميز وأدوات واضحة.
 *
 * العقد:
 *   - التوليد من /api/documents/[id]/exam (كريدت واحد — نفس Credits الموحد).
 *   - التصحيح دالة نقية محلياً (gradeExamAnswers) — بلا AI ولا Credits.
 *   - صفحات المراجعة تقفز لمكانها في المستكشف عبر onJumpToPage.
 *   - RTL بالكامل.
 *   - فلاش كارد جديد: Question front / Answer back، بتصميم بطاقات كبير.
 */

import { useState, useRef } from "react";

import {
  gradeExamAnswers,
  type ExamQuestion,
  type GradedQuestion,
  type FlashcardAnswer,
} from "@/lib/ai/ingest/exam-from-document";

type ExamResponse = {
  ok: true;
  questions: ExamQuestion[];
  citation: { documentId: string; title: string };
};

const COUNT_OPTIONS = [5, 10, 15] as const;

type QuizMode = "mcq" | "flashcards";

export default function DocumentSelfQuiz({
  documentId,
  onJumpToPage,
}: {
  documentId: string;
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
  // Flashcard mode state
  const [mode, setMode] = useState<"mcq" | "flashcards">("mcq");
  const [currentFlashcardIndex, setCurrentFlashcardIndex] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);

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
            : "تعذّر توليد الامتحان Currently.",
        );
        return;
      }
      setQuestions(data.questions);
      setAnswers(new Array(data.questions.length).fill(null));
      setGraded(null);
      // Reset flashcard mode to first card
      setCurrentFlashcardIndex(0);
      setShowAnswer(false);
      // Reset mode to MCQ by default
      setMode("mcq");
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

      {/* Mode toggle */}
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <button
          onClick={() => setMode("mcq")}
          className={`btn text-xs transition-colors ${
            mode === "mcq" ? "btn-marker" : "btn-quiet"
          }`}
          title="وضع الأسئلة المتعددة"
        >
          MCQ
        </button>
        <button
          onClick={() => setMode("flashcards")}
          className={`btn text-xs transition-colors ${
            mode === "flashcards" ? "btn-marker" : "btn-quiet"
          }`}
          title="وضع الفلاش كارد"
        >
          Flash
        </button>
      </div>

      <p className="text-xs text-ink-soft">
        {answeredCount}
          ? answeredCount >= questions?.length
            ? "جرب الفلاش كارد من القائمة العلوية"
            : `جاوبت على ${answeredCount} من ${questions?.length}`
          : `ولّد امتحانًا من محاضرك — كل سؤال مرتبط بصفحة مصدره`
      </p>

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

      {questions && !graded && (
        <>
          {mode === "mcq" && (
            <ol className="space-y-4">
              {questions.map((q, qi) => (
                <li key={q.id} className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-ink leading-7">
                      <span className="ltr-num">{qi + 1}</span>. {q.text}
                    </p>
                    {q.origin === "extracted" && (
                      <span className="tag mr-2 align-middle text-emerald-600 dark:text-emerald-400">
                        من المحاضرة
                      </span>
                    )}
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
                </div>
              ))}
            </ol>
          )}

          {mode === "flashcards" && (
            <FlashcardMode
              questions={questions}
              currentIndex={currentFlashcardIndex}
              setCurrentIndex={setCurrentFlashcardIndex}
              showAnswer={showAnswer}
              setShowAnswer={setShowAnswer}
              onJumpToPage={onJumpToPage}
            />
          )}

          {answeredCount > 0 && mode === "mcq" && (
            <div className="flex items-center gap-3 flex-wrap border-t border-rule pt-3">
              <button
                onClick={handleSubmit}
                disabled={answeredCount === 0}
                className="btn btn-marker text-sm disabled:opacity-40"
              >
                سلّم وصحّح
              </button>
              <span className="text-xs text-ink-soft">
                جاوبت على <span className="ltr-num">{answeredCount}</span> من{" "}{" "}
                <span className="ltr-num">{questions.length}</span>
              </span>
            </div>
          )}
        </>
      )}

      {answeredCount > 0 && mode === "flashcards" && (
        <div className="flex items-center gap-3 flex-wrap border-t border-rule pt-3">
          <button
            onClick={() => {
              setGraded(
                gradeExamAnswers(questions!, answers ?? new Array(questions?.length).fill(0))
              );
              setMode("mcq");
              setCurrentFlashcardIndex(0);
              setShowAnswer(false);
            }}
            className="btn btn-marker text-sm disabled:opacity-40"
          >
            سلّم وصحّح
          </button>
        </div>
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
                setMode("mcq");
                setCurrentFlashcardIndex(0);
                setShowAnswer(false);
              }}
              className="btn btn-quiet text-xs"
            >
              امتحان جديد
            </button>
          </div>

          {/* Performance verdict */}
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
            <div
              className="rounded-[var(--r-sm)] border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40"
            >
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
                ))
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
                            : "بلا إجابة"}
                      — الصحيح:{" "}
                      {q.type === "mcq" && q.options
                        ? q.options[r.correctAnswer]
                        : r.correctAnswer === 0
                          ? "صح"
                          : "خطأ"}
                    </p>
                  </li>
                )
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

function FlashcardMode({
  questions,
  currentIndex,
  setCurrentIndex,
  showAnswer,
  setShowAnswer,
  onJumpToPage,
}: {
  questions: ExamQuestion[];
  currentIndex: number;
  setCurrentIndex: (current: number) => void;
  showAnswer: boolean;
  setShowAnswer: (show: boolean) => void;
  onJumpToPage: (page: number) => void;
}) {
  const currentQuestion =
    questions[currentIndex] ?? null;
  const isLast = currentIndex === questions.length - 1;

  return (
    <div
      className="relative w-full max-w-2xl mx-auto rounded-[var(--r-sm)] border border-rule bg-paper p-6 dark:bg-paper-950 shadow-lg transform transition-transform duration-500 ${
        showAnswer ? "rotate-y-180" : "rotate-y-0"
      }"
      aria-label={showAnswer ? "ظهر الإجابة" : "แสดง السؤال"}
      onClick={() => setShowAnswer(!showAnswer)}
    >
      {/* Front side: Question */}
      <div className="absolute front side z-10 h-full flex flex-col justify-between p-4">
        <p className="text-lg font-semibold text-ink leading-relaxed">
          {currentQuestion?.text}
        </p>
        {currentQuestion?.type === "mcq" && currentQuestion?.options && (
          <div className="mt-3 space-y-2">
            {currentQuestion.options.map((opt, oi) => (
              <label
                key={oi}
                className="btn btn-quiet text-sm w-full px-3 py-1.5 rounded-[var(--r-sm)] border border-rule transition-colors cursor-pointer"
                style={{
                  background:
                    currentQuestion.correctAnswer === oi
                      ? "bg-emerald-100"
                      : "transparent",
                  borderColor:
                    currentQuestion.correctAnswer === oi
                      ? "emerald-400"
                      : "var(--border-rule)",
                }}
              >
                <input
                  type="radio"
                  name={`fc-${currentQuestion.id}`}
                  checked={false}
                  className="hidden"
                />
                <span className="text-ink">{opt}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Navigation hints */}
        <div className="absolute bottom-3 left-0 right-0 flex justify-between px-2">
          {currentIndex > 0 && (
            <button
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              className="btn btn-quiet text-xs px-2 py-1"
              aria-label="البطاقة السابقة"
            >
              ‹
            </button>
          )}
          {isLast ? null : (
            <button
              onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
              className="btn btn-quiet text-xs px-2 py-1"
              aria-label="البطاقة التالية"
            >
              ›
            </button>
          )}
        </div>
      </div>

      {/* Back side: Answer */}
      <div
        className="absolute back side z-10 h-full flex flex-col justify-between p-4 opacity-0 ${
          showAnswer ? "opacity-100" : "opacity-0"
        } transition-opacity duration-300"
      >
        <p className="text-lg font-medium text-emerald-600 leading-relaxed">
          {currentQuestion?.type === "mcq" && currentQuestion.options
            ? `الإجابة الصحيحة: ${currentQuestion.options[currentQuestion.correctAnswer]}`
            : "صح"}
        </p>
        <p className="text-sm text-ink-soft mt-2">{currentQuestion?.text}</p>
        {currentIndex > 0 && (
          <button
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
            className="btn btn-quiet text-xs mt-2"
            aria-label="البطاقة السابقة"
          >
            ‹
          </button>
        )}
        {isLast ? null : (
          <button
            onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
            className="btn btn-quiet text-xs mt-2"
            aria-label="البطاقة التالية"
          >
            ›
          </button>
        )}
      </div>
    </div>
  );
}