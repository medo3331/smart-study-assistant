"use client";

import { useCallback, useEffect, useState } from "react";

/* ============================================================================
   تشخيص AI — لكل مادة، مبنية على محاضرات الطالب نفسه
   ----------------------------------------------------------------------------
   مادتك مش في بنك الأسئلة الرسمي؟ هنا Magicly تبني تشخيص من تفريغ محاضراتك
   (كريدت واحد). مفتاح الإجابة في السيرفر — التصحيح بيحصل عبر الـRPC فقط.
   الأسئلة بتتعرض واحدة وراء التانية، والنتيجة breakdown صادق بدون وعود.
   ========================================================================== */

interface AiQuestion {
  id: string;
  question_number: number;
  question_text: string;
  options: string[];
}

interface StartResponse {
  session_id: string;
  subject_name: string;
  question_count: number;
  questions: AiQuestion[];
}

interface SubmitResult {
  score: number;
  total: number;
  score_percentage: number;
  correct_count: number;
  wrong_count: number;
  breakdown: Array<{ question_id: string; selected_option_index: number; is_correct: boolean }>;
}

interface LectureChip {
  id: string;
  title: string;
}

type Stage = "intro" | "generating" | "quiz" | "submitting" | "result";

export function AIDiagnosticFlow({ defaultSubject }: { defaultSubject?: string }) {
  const [stage, setStage] = useState<Stage>("intro");
  const [error, setError] = useState<string | null>(null);

  // الإدخال
  const [subject, setSubject] = useState(defaultSubject ?? "");
  const [lectures, setLectures] = useState<LectureChip[]>([]);
  const [selectedLectures, setSelectedLectures] = useState<Set<string>>(new Set());

  // الجلسة
  const [sessionId, setSessionId] = useState("");
  const [questions, setQuestions] = useState<AiQuestion[]>([]);
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<SubmitResult | null>(null);

  /* محاضرات الطالب — under RLS، التفريغ بيتحقق في السيرفر. */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const sb = createClient();
        const { data } = await sb
          .from("lectures")
          .select("id, title")
          .order("created_at", { ascending: false })
          .limit(20);
        if (!alive) return;
        const rows = (data ?? []) as LectureChip[];
        setLectures(rows);
        // أول ٣ محاضرات مختارة تلقائيًا — بداية بضغطة واحدة.
        setSelectedLectures(new Set(rows.slice(0, 3).map((r) => r.id)));
      } catch {
        // القراءة اختيارية — الرسالة بتظهر عند التوليد لو مفيش تفريغ.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggleLecture = useCallback((id: string) => {
    setSelectedLectures((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  async function start() {
    if (stage !== "intro") return;
    setError(null);
    if (!subject.trim()) {
      setError("اكتب اسم المادة.");
      return;
    }
    if (selectedLectures.size === 0) {
      setError("اختار محاضرة واحدة على الأقل.");
      return;
    }
    setStage("generating");
    try {
      const res = await fetch("/api/diagnostic/ai/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subjectName: subject.trim(), lectureIds: [...selectedLectures] }),
      });
      const json = (await res.json().catch(() => null)) as
        | (StartResponse & { error?: string })
        | { error?: string }
        | null;
      if (!res.ok || !json || !("questions" in json) || !Array.isArray(json.questions)) {
        setError((json as { error?: string } | null)?.error ?? "تعذر توليد التشخيص — جرّب تاني.");
        setStage("intro");
        return;
      }
      setSessionId(json.session_id);
      setQuestions(json.questions);
      setCurrent(0);
      setAnswers({});
      setStage("quiz");
    } catch {
      setError("تعذر الاتصال — جرّب تاني.");
      setStage("intro");
    }
  }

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
          answers: questions.map((q) => ({ question_id: q.id, selected_option_index: answers[q.id] })),
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; data?: SubmitResult; error?: string }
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

  function reset() {
    setStage("intro");
    setSessionId("");
    setQuestions([]);
    setAnswers({});
    setResult(null);
    setError(null);
    setCurrent(0);
  }

  /* ── النتيجة ── */
  if (stage === "result" && result) {
    const percent = Math.round(result.score_percentage);
    const verdict =
      percent >= 80
        ? { icon: "🌟", text: "مستواك قوي في المادة دي — ركّز على المراجعة." }
        : percent >= 50
          ? { icon: "💪", text: "أساس موجود — ركّز على الأجزاء اللي غلطت فيها." }
          : { icon: "🧯", text: "محتاج تبدأ من الأساسيات — الخطة هتساعدك بالترتيب." };
    return (
      <div className="space-y-4">
        <div className="rounded-3xl border bg-white p-6 text-center shadow-sm dark:bg-transparent">
          <div className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-500/15 text-3xl">
            {verdict.icon}
          </div>
          <p className="mt-3 text-3xl font-bold">
            {percent}%<span className="ms-2 text-sm font-normal opacity-60">({result.score} من {result.total})</span>
          </p>
          <p className="mt-2 text-sm leading-relaxed opacity-80">{verdict.text}</p>
        </div>

        <ol className="space-y-1.5">
          {questions.map((q, i) => {
            const b = result.breakdown.find((x) => x.question_id === q.id);
            const ok = b?.is_correct ?? false;
            return (
              <li
                key={q.id}
                className={`rounded-2xl border px-4 py-2.5 text-sm ${ok ? "border-emerald-500/40" : "border-red-500/40 bg-red-500/5"}`}
              >
                <span className="me-2">{ok ? "✅" : "❌"}</span>
                <span className="font-semibold">س{i + 1}.</span>{" "}
                {q.question_text.length > 80 ? `${q.question_text.slice(0, 80)}…` : q.question_text}
              </li>
            );
          })}
        </ol>

        <button
          onClick={reset}
          className="w-full rounded-xl border px-4 py-3 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10"
        >
          تشخيص جديد
        </button>
      </div>
    );
  }

  /* ── الكويز — سؤال وراء سؤال ── */
  if (stage === "quiz" || stage === "submitting") {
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
        </p>

        {q && (
          <div className="rounded-3xl border bg-white p-6 shadow-sm dark:bg-transparent">
            <p className="text-base font-bold leading-relaxed">{q.question_text}</p>
            <div className="mt-4 space-y-2">
              {q.options.map((opt, i) => (
                <button
                  key={i}
                  onClick={() => pick(i)}
                  disabled={stage === "submitting"}
                  className={`block w-full rounded-2xl border px-4 py-3 text-start text-sm transition ${
                    picked === i
                      ? "border-emerald-500 bg-emerald-500/10 font-semibold shadow-sm"
                      : "hover:border-emerald-500/50 hover:bg-black/5 dark:hover:bg-white/10"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex items-center gap-3">
          {current > 0 && (
            <button
              onClick={() => setCurrent((c) => c - 1)}
              disabled={stage === "submitting"}
              className="rounded-xl border px-4 py-3 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
            >
              السؤال اللي فات
            </button>
          )}
          {current < questions.length - 1 ? (
            <button
              onClick={() => setCurrent((c) => c + 1)}
              className="flex-1 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 sm:flex-none sm:px-8"
            >
              التالي
            </button>
          ) : (
            <button
              onClick={() => void finish()}
              disabled={stage === "submitting"}
              className="flex-1 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none sm:px-8"
            >
              {stage === "submitting" ? "بيصحّح…" : "سلّم وصحّح"}
            </button>
          )}
        </div>
      </div>
    );
  }

  /* ── الإدخال / التوليد ── */
  return (
    <div className="space-y-4">
      <div className="rounded-3xl border bg-white p-6 shadow-sm dark:bg-transparent">
        <div className="flex items-start gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-xl shadow-sm">
            🤖
          </div>
          <div>
            <h3 className="text-base font-bold leading-snug">تشخيص AI من محاضراتك</h3>
            <p className="mt-1 text-sm leading-relaxed opacity-70">
              بنبني {8} أسئلة من تفريغ محاضراتك الحقيقي — مفيش أسئلة من الهوا. التوليد بيستهلك
              كريدت واحد.
            </p>
          </div>
        </div>

        <label className="mt-5 block">
          <span className="text-sm font-semibold">اسم المادة</span>
          <input
            className="mt-1 w-full rounded-2xl border bg-transparent px-4 py-3 text-sm font-semibold outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={120}
            placeholder="مثال: التفاضل والتكامل — أو أي مادة من خطتك"
          />
        </label>

        {lectures.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold opacity-60">
              المحاضرات ({selectedLectures.size} مختارة — الخطة: أول ٣ تلقائيًا)
            </p>
            <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {lectures.map((l) => (
                <button
                  key={l.id}
                  onClick={() => toggleLecture(l.id)}
                  className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition ${
                    selectedLectures.has(l.id)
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

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>

      <button
        onClick={() => void start()}
        disabled={stage === "generating"}
        className="w-full rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-8 py-3.5 text-sm font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-60"
      >
        {stage === "generating" ? "بيولّد الأسئلة من محاضراتك…" : "ولّد التشخيص ⚡ (كريدت واحد)"}
      </button>
    </div>
  );
}
