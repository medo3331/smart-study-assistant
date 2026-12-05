"use client";

// components/lab/LabPanel.tsx
//
// Phase 8 — لوحة مختبر الكود (S6): محرر + تشغيل معزول + نتائج + تلميحات.
//
// القواعد:
//   - العميل يرسل كوده فقط — الدرجة والنتائج تأتي محسوبة من السيرفر عبر
//     buildClientRunSummary (test cases لا تغادر السيرفر أبدًا).
//   - بلا لمس UnifiedChat.tsx — اللوحة تُركَّب من AgentArtifacts (artifact
//     kind "lab_open") أو من صفحة الدرس لاحقًا (Phase 10).
//   - زائر؟ الراوت يرجع 401 لطيف — اللوحة تعرضه كما هو (نمط artifact error).

import { useCallback, useEffect, useState } from "react";
import { CodeEditor } from "./CodeEditor";
import type { ClientRunSummary } from "@/lib/lab/grade";
import type { ClientSafeLabExercise } from "@/lib/lab/exercises";

const RUN_STATUS_LABELS: Record<string, string> = {
  ok: "التشغيل نجح ✅",
  compile_error: "فشل الترجمة — اقرأ رسالة الخطأ وحدد السطر",
  runtime_error: "خطأ أثناء التشغيل — راجع رسالة الخطأ",
  timeout: "انتهى وقت التشغيل — راجع الحلقات (ممكن حلقة لا تنتهي؟)",
  provider_error: "بيئة التنفيذ غير متاحة حاليًا",
};

export function LabPanel({
  exerciseId,
  topic,
  language,
  title,
  starterCode,
  brief,
  compact = false,
}: {
  exerciseId?: string;
  topic?: string;
  language?: string;
  title?: string;
  starterCode?: string;
  brief?: string;
  compact?: boolean;
}) {
  const [exercise, setExercise] = useState<ClientSafeLabExercise | null>(null);
  const [code, setCode] = useState(starterCode || "");
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<ClientRunSummary | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [hints, setHints] = useState<string[]>([]);
  const [hintLoading, setHintLoading] = useState(false);

  // تحميل التمرين — بالمعرّف أو بأول تطابق للموضوع.
  useEffect(() => {
    let alive = true;
    async function load() {
      if (!exerciseId && !topic) return;
      try {
        const url = exerciseId
          ? `/api/lab/exercises?id=${encodeURIComponent(exerciseId)}`
          : `/api/lab/exercises?topic=${encodeURIComponent(topic || "")}&language=${encodeURIComponent(language || "")}`;
        const res = await fetch(url);
        const data = await res.json().catch(() => null);
        if (!alive) return;
        const ex: ClientSafeLabExercise | undefined = exerciseId
          ? data?.exercise
          : data?.exercises?.[0];
        if (ex) {
          setExercise(ex);
          if (!starterCode && ex.starterCode) setCode(ex.starterCode);
        }
      } catch {
        // صامت — اللوحة تعمل بالكود الابتدائي الممرر.
      }
    }
    void load();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exerciseId, topic, language]);

  const run = useCallback(async () => {
    const targetId = exercise?.id || exerciseId;
    if (!targetId || !code.trim() || running) return;
    setRunning(true);
    setRunError(null);
    setResult(null);
    try {
      const res = await fetch("/api/lab/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exerciseId: targetId, code }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setRunError(data?.error?.message || "تعذّر التشغيل — جرب تاني.");
        return;
      }
      setAttemptId(typeof data?.attemptId === "string" ? data.attemptId : null);
      if (data?.result) setResult(data.result as ClientRunSummary);
    } catch {
      setRunError("تعذّر الاتصال بالمختبر — جرب تاني.");
    } finally {
      setRunning(false);
    }
  }, [code, exercise, exerciseId, running]);

  const requestHint = useCallback(async () => {
    const targetId = exercise?.id || exerciseId;
    if (!targetId || hintLoading) return;
    setHintLoading(true);
    try {
      const res = await fetch("/api/lab/hint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exerciseId: targetId,
          hintLevel: hints.length + 1,
          ...(attemptId ? { attemptId } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && typeof data?.hint === "string") {
        setHints((prev) => [...prev, data.hint]);
      }
    } catch {
      // صامت — زر التلميح يبقى متاحًا للمحاولة التالية.
    } finally {
      setHintLoading(false);
    }
  }, [attemptId, exercise, exerciseId, hintLoading, hints.length]);

  const displayTitle = title || exercise?.title || (topic ? `تمرين: ${topic}` : "مختبر الكود");
  const hintsAvailable = (exercise?.hintsCount ?? 0) > hints.length;

  return (
    <div className={compact ? "mt-2 space-y-2" : "space-y-3"} dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 text-xs font-bold">🧪 {displayTitle}</p>
        {(exercise?.language || language) && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-rule text-ink-soft">
            {exercise?.language || language}
          </span>
        )}
      </div>

      {(brief || exercise?.brief) && (
        <p className="m-0 text-xs leading-6 text-ink-soft">{brief || exercise?.brief}</p>
      )}

      <CodeEditor value={code} onChange={setCode} language={exercise?.language || language} />

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void run()}
          disabled={running || !code.trim() || !(exercise?.id || exerciseId)}
          className="text-xs font-bold px-3 py-1.5 rounded-full text-[var(--on-accent)] disabled:opacity-50"
          style={{ background: "linear-gradient(90deg, var(--accent), var(--accent-highlight))" }}
        >
          {running ? "⏳ بيتشغّل..." : "▶️ شغّل الكود"}
        </button>
        {hintsAvailable && (
          <button
            type="button"
            onClick={() => void requestHint()}
            disabled={hintLoading}
            className="text-xs font-bold px-3 py-1.5 rounded-full border border-rule bg-paper text-ink-soft hover:bg-paper-3 transition disabled:opacity-50"
          >
            {hintLoading ? "⏳..." : `💡 تلميح (${hints.length + 1})`}
          </button>
        )}
      </div>

      {runError && <p className="m-0 text-xs text-rose-600">⚠️ {runError}</p>}

      {result && (
        <div className="rounded-lg border border-rule p-2 space-y-1.5">
          <p className="m-0 text-xs font-bold">
            {RUN_STATUS_LABELS[result.runStatus] || result.runStatus}
            {" — "}
            اختبارات ناجحة: {result.testsPassed}/{result.testsTotal}
            {typeof result.execMs === "number" ? ` • ${result.execMs}ms` : ""}
          </p>
          {result.outcomes.length > 0 && (
            <ul className="m-0 p-0 list-none space-y-0.5">
              {result.outcomes.map((o, i) => (
                <li key={i} className="text-[11px] font-mono" dir="ltr">
                  <span className={o.passed ? "text-emerald-600" : "text-rose-600"}>
                    {o.passed ? "✔" : "✘"}
                  </span>{" "}
                  {o.hidden ? "hidden test" : o.name}
                </li>
              ))}
            </ul>
          )}
          {result.stderr.trim() && (
            <pre className="m-0 p-2 rounded bg-black/80 text-[11px] leading-5 font-mono text-rose-300 whitespace-pre-wrap overflow-x-auto" dir="ltr">
              {result.stderr}
            </pre>
          )}
          {!result.stderr.trim() && result.stdout.trim() && (
            <pre className="m-0 p-2 rounded bg-black/80 text-[11px] leading-5 font-mono text-slate-200 whitespace-pre-wrap overflow-x-auto" dir="ltr">
              {result.stdout}
            </pre>
          )}
          {result.failureSummary && (
            <p className="m-0 text-[11px] text-ink-soft">{result.failureSummary}</p>
          )}
        </div>
      )}

      {hints.length > 0 && (
        <ol className="m-0 ps-4 space-y-1">
          {hints.map((h, i) => (
            <li key={i} className="text-xs leading-6 text-ink-soft">
              💡 {h}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
