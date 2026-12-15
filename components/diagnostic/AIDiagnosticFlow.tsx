"use client";

import { useState } from "react";

import { AiQuizRunner, type QuizQuestion } from "./AiQuizRunner";
import { useLectureChips } from "./useLectureChips";

/* ============================================================================
   تشخيص AI — لكل مادة، مبنية على محاضرات الطالب نفسه
   ----------------------------------------------------------------------------
   مادتك مش في بنك الأسئلة الرسمي؟ هنا Magicly تبني تشخيص من تفريغ محاضراتك
   (كريدت واحد). مفتاح الإجابة في السيرفر — التصحيح بيحصل عبر الـRPC فقط.
   في وضع final_sim: ١٠ أسئلة بوقت حقيقي (وضع ليلة الامتحان).
   ========================================================================== */

interface StartResponse {
  session_id: string;
  subject_name: string;
  question_count: number;
  questions: QuizQuestion[];
  /** مصدر الأسئلة بصدق: من ملفات الطالب أو من اسم المادة. */
  source?: "lectures" | "topic_only";
}

export function AIDiagnosticFlow({
  defaultSubject,
  mode = "diagnostic",
  defaultQuestionCount,
}: {
  defaultSubject?: string;
  /** final_sim = محاكاة نهائية بوقت حقيقي (وضع ليلة الامتحان). */
  mode?: "diagnostic" | "final_sim";
  /**
   * عدد أسئلة المحاكاة من Blueprint الفاينل (رابط البوس بيبعته) —
   * بيتطبق على وضع final_sim بس، والتشخيص العادي بيحافظ على عدده الثابت.
   */
  defaultQuestionCount?: number;
}) {
  const isSim = mode === "final_sim";
  const [stage, setStage] = useState<"intro" | "generating" | "quiz">("intro");
  const [error, setError] = useState<string | null>(null);

  // الإدخال
  const [subject, setSubject] = useState(defaultSubject ?? "");
  const { lectures, selected, toggle } = useLectureChips();

  // الجلسة
  const [sessionId, setSessionId] = useState("");
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);

  async function start(allowTopicOnly = false) {
    if (stage !== "intro") return;
    setError(null);
    if (!subject.trim()) {
      setError("اكتب اسم المادة.");
      return;
    }
    if (selected.size === 0 && !allowTopicOnly) {
      setError("اختار محاضرة واحدة على الأقل — أو ولّد من اسم المادة من غير ملفات.");
      return;
    }
    setStage("generating");
    try {
      const res = await fetch("/api/diagnostic/ai/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subjectName: subject.trim(),
          lectureIds: [...selected],
          mode,
          allowTopicOnly,
          // Blueprint الفاينل: عدد MCQ المعلن من الطالب (سيرفر هو اللي بيتحقق)
          ...(isSim && typeof defaultQuestionCount === "number"
            ? { questionCount: defaultQuestionCount }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | (StartResponse & { error?: string; duration_seconds?: number | null })
        | { error?: string }
        | null;
      if (!res.ok || !json || !("questions" in json) || !Array.isArray(json.questions)) {
        setError((json as { error?: string } | null)?.error ?? "تعذر توليد التشخيص — جرّب تاني.");
        setStage("intro");
        return;
      }
      setSessionId(json.session_id);
      setQuestions(json.questions);
      setDurationSeconds(
        isSim && typeof json.duration_seconds === "number" ? json.duration_seconds : null
      );
      setStage("quiz");
    } catch {
      setError("تعذر الاتصال — جرّب تاني.");
      setStage("intro");
    }
  }

  function reset() {
    setStage("intro");
    setSessionId("");
    setQuestions([]);
    setDurationSeconds(null);
    setError(null);
  }

  if (stage === "quiz" && sessionId && questions.length > 0) {
    return (
      <AiQuizRunner
        sessionId={sessionId}
        questions={questions}
        subject={subject.trim()}
        isSim={isSim}
        durationSeconds={durationSeconds}
        onReset={reset}
      />
    );
  }

  /* ── الإدخال / التوليد ── */
  return (
    <div className="space-y-4">
      <div className="rounded-3xl border bg-white p-6 shadow-sm dark:bg-transparent">
        <div className="flex items-start gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-xl shadow-sm">
            {isSim ? "🎬" : "🤖"}
          </div>
          <div>
            <h3 className="text-lg font-bold leading-snug">
              {isSim ? "محاكاة الامتحان النهائي — وقت حقيقي" : "تشخيص AI من محاضراتك"}
            </h3>
            <p className="mt-1.5 text-base leading-relaxed opacity-70">
              {isSim
                ? "١٠ أسئلة في ١٥ دقيقة من محاضراتك الحقيقية (صوت أو PDF من مساحة العمل) — نفس إحساس اللجنة. التوليد بيستهلك كريدت واحد."
                : "بنبني ٨ أسئلة من محاضراتك الحقيقية — تفريغ الصوت أو شرح الـPDF من مساحة العمل. مفيش أسئلة من الهوا. التوليد بيستهلك كريدت واحد."}
            </p>
          </div>
        </div>

        <label className="mt-5 block">
          <span className="text-base font-bold">اسم المادة</span>
          <input
            className="mt-1.5 w-full rounded-2xl border bg-transparent px-4 py-3.5 text-base font-semibold outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={120}
            placeholder="مثال: التفاضل والتكامل — أو أي مادة من خطتك"
          />
        </label>

        {lectures.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold opacity-60">
              المحاضرات ({selected.size} مختارة — الخطة: أول ٣ تلقائيًا · صوت أو PDF من مساحة العمل)
            </p>
            <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {lectures.map((l) => (
                <button
                  key={l.id}
                  onClick={() => toggle(l.id)}
                  className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition ${
                    selected.has(l.id)
                      ? "border-emerald-500 bg-emerald-500/10 font-semibold shadow-sm"
                      : "opacity-80 hover:border-emerald-500/40"
                  }`}
                  title={l.title}
                >
                  {l.title}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* مفيش محاضرات مختارة؟ البدائل واضحة: ارفع — أو ولّد من الاسم */}
        {lectures.length === 0 && (
          <div className="mt-4 rounded-2xl border border-dashed border-rule p-4 text-center space-y-2">
            <p className="text-sm leading-relaxed opacity-70">
              مفيش محاضرات في مكتبتك لسه — ارفع محاضرة المادة (صوت أو PDF)، أو خلّي ماجيك يولّد الأسئلة من اسم المادة مباشرة.
            </p>
            <a
              href="/lecture-transcription"
              className="inline-block rounded-xl border border-emerald-500/40 px-4 py-2 text-xs font-bold transition hover:bg-emerald-500/10"
            >
              📂 ارفع محاضرة
            </a>
          </div>
        )}

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>

      <button
        onClick={() => void start(false)}
        disabled={stage === "generating"}
        className="w-full rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-8 py-3.5 text-sm font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-60"
      >
        {stage === "generating"
          ? "بيولّد الأسئلة من محاضراتك…"
          : isSim
            ? "ابدأ المحاكاة ⏱️ (كريدت واحد)"
            : "ولّد التشخيص ⚡ (كريدت واحد)"}
      </button>

      {/* بديل صريح: توليد من اسم المادة بدون ملفات — دقة أقل وموضّح للطالب */}
      <button
        onClick={() => void start(true)}
        disabled={stage === "generating"}
        className="w-full rounded-xl border border-rule px-8 py-2.5 text-xs font-bold text-ink-soft transition hover:border-emerald-500/40 hover:text-ink disabled:opacity-60"
      >
        مفيش ملفات؟ ولّد من اسم المادة مباشرة (أقل دقة — بدون محاضراتك)
      </button>
    </div>
  );
}
