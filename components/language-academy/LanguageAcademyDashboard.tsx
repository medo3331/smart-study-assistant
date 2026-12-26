"use client";

// components/language-academy/LanguageAcademyDashboard.tsx
//
// Phase 5 — واجهة أكاديمية اللغة (/language-academy).
//
// القواعد:
//   - كل البيانات من الـ APIs: /api/language-academy/{dashboard,placement,vocab,
//     exercises,writing,speaking} — ولا حالة محلية مخترَعة.
//   - لا نسب تقدم مخترَعة: percent = null ⇒ «بيانات غير كافية» (نفس عقد
//     lib/language-academy/progress.ts).
//   - التمارين الحتمية والمفردات مجانة؛ تصحيح الكتابة فقط يستهلك كريدت
//     (يظهر تنبيه السعر في الواجهة).
//   - التحدث uses السبسترايت الحالي: useSpeak(lang="en") للقراءة وuseMic(lang="en")
//     للتعرف — بلا pipeline صوت جديد. مسار احتياطي deterministic: إدخال التفريغ
//     يدويًا لنفسendpoint التصحيح.
//   - حالات loading / empty / error مع زر إعادة المحاولة لكل قسم.
//   - التحميل المتزامن: dashboard + أسئلة التحديد في Promise.allSettled.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useMic, useSpeak } from "@/lib/speech";
import type {
  CefrLevel,
  ClientPlacementQuestion,
  CefrPlacementReport,
  LanguageGoal,
  LanguagePlanStep,
} from "@/lib/language-academy/cefr";
// تسميات فقط من labels.ts — **لا value-import من cefr.ts في كود عميل**
// (بنك الأسئلة correctIndex سيرفر-فقط).
import { CEFR_LEVEL_LABELS, LANGUAGE_GOAL_LABELS } from "@/lib/language-academy/labels";
import type { ClientLanguageExercise } from "@/lib/language-academy/exercises";
import type { ClientVocabCard } from "@/lib/language-academy/vocab";
import type { ClientSpeakingPhrase } from "@/lib/language-academy/speaking";
import type { SkillProgress } from "@/lib/language-academy/progress";

type LoadState = "loading" | "ready" | "error";
type Tab = "home" | "placement" | "vocab" | "exercises" | "writing" | "speaking";

interface DashboardData {
  profile: { cefrLevel: CefrLevel; goal: LanguageGoal } | null;
  plan: LanguagePlanStep[] | null;
  skillProgress: SkillProgress[];
  vocab: { total: number; due: number; mastered: number };
}

const SKILL_LABELS: Record<string, string> = {
  grammar: "القواعد",
  reading: "القراءة",
  listening: "الاستماع",
  speaking: "التحدث",
  vocabulary: "المفردات",
  writing: "الكتابة",
};

const BAND_LABELS: Record<string, string> = {
  basics: "أساس",
  weak: "ضعيف",
  reinforce: "تعزيز",
  challenge: "تحدٍّ",
  unknown: "غير معروف",
};

const TABS: { id: Tab; label: string }[] = [
  { id: "home", label: "الرئيسية" },
  { id: "placement", label: "تحديد المستوى" },
  { id: "vocab", label: "المفردات" },
  { id: "exercises", label: "التمارين" },
  { id: "writing", label: "الكتابة" },
  { id: "speaking", label: "التحدث" },
];

const TAB_IDS: readonly Tab[] = ["home", "placement", "vocab", "exercises", "writing", "speaking"];

export function LanguageAcademyDashboard() {
  const [tab, setTab] = useState<Tab>("home");
  const [dash, setDash] = useState<DashboardData | null>(null);
  const [dashState, setDashState] = useState<LoadState>("loading");
  const [authRequired, setAuthRequired] = useState(false);

  // 🔗 روابط عميقة: /language-academy?tab=vocab … (بتُستخدم من أدوات الدرس وبطاقة التقدم)
  useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t && (TAB_IDS as readonly string[]).includes(t)) setTab(t as Tab);
    } catch {
      /* ignore */
    }
  }, []);

  const selectTab = (next: Tab) => {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "home") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* ignore */
    }
  };

  const loadDashboard = useCallback(async () => {
    setDashState("loading");
    try {
      const res = await fetch("/api/language-academy/dashboard", { cache: "no-store" });
      if (res.status === 401) {
        setAuthRequired(true);
        setDashState("ready");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setDash((await res.json()) as DashboardData);
      setDashState("ready");
    } catch {
      setDashState("error");
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  if (authRequired) {
    return (
      <div className="mx-auto max-w-3xl p-6 text-center space-y-3">
        <p className="text-lg font-bold">لازم تسجّل دخول الأول عشان تستخدم أكاديمية اللغة.</p>
        <Link
          href="/login?next=/language-academy"
          className="inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white"
        >
          تسجيل الدخول
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4">
      <header className="space-y-1">
        <h1 className="text-xl font-extrabold">أكاديمية اللغة</h1>
        {dash?.profile && (
          <p className="text-sm text-ink-soft">
            مستواك: <span className="font-bold">{CEFR_LEVEL_LABELS[dash.profile.cefrLevel]}</span> · الهدف:{" "}
            {LANGUAGE_GOAL_LABELS[dash.profile.goal]}
          </p>
        )}
      </header>

      <nav className="flex flex-wrap gap-2" aria-label="أقسام الأكاديمية">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => selectTab(t.id)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
              tab === t.id ? "border-emerald-600 bg-emerald-50 text-emerald-700" : "border-rule"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "home" && (
        <HomeTab dash={dash} dashState={dashState} onRetry={loadDashboard} onGo={selectTab} />
      )}
      {tab === "placement" && <PlacementTab onDone={loadDashboard} />}
      {tab === "vocab" && <VocabTab level={dash?.profile?.cefrLevel ?? null} />}
      {tab === "exercises" && <ExercisesTab level={dash?.profile?.cefrLevel ?? null} />}
      {tab === "writing" && <WritingTab />}
      {tab === "speaking" && <SpeakingTab level={dash?.profile?.cefrLevel ?? null} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* الرئيسية — الملف + الخطة + تقدم المهارات                                      */
/* -------------------------------------------------------------------------- */

function HomeTab({
  dash,
  dashState,
  onRetry,
  onGo,
}: {
  dash: DashboardData | null;
  dashState: LoadState;
  onRetry: () => void;
  onGo: (t: Tab) => void;
}) {
  if (dashState === "loading") return <p className="text-sm text-ink-soft">بيحمّل…</p>;
  if (dashState === "error")
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-soft">تعذّر تحميل اللوحة.</p>
        <button onClick={onRetry} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">
          إعادة المحاولة
        </button>
      </div>
    );
  if (!dash) return null;

  return (
    <div className="space-y-6">
      {!dash.profile && (
        <section className="rounded-xl border border-dashed border-rule p-4 space-y-2">
          <p className="text-sm font-bold">لسه ما تحديدش مستواك</p>
          <p className="text-sm text-ink-soft">اعمل اختبار تحديد المستوى CEFR عشان نخصصلك الخطة.</p>
          <button
            onClick={() => onGo("placement")}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white"
          >
            ابدأ اختبار التحديد
          </button>
        </section>
      )}

      {dash.plan && (
        <section className="rounded-xl border border-rule p-4 space-y-2">
          <h2 className="text-base font-bold">خطلتلك الشخصية</h2>
          <ol className="list-decimal pr-4 space-y-1 text-sm">
            {dash.plan.map((step) => (
              <li key={step.seq}>
                <span className="font-bold">{SKILL_LABELS[step.skill]}: </span>
                {step.title} — <span className="text-ink-soft">{step.description}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="rounded-xl border border-rule p-4 space-y-3">
        <h2 className="text-base font-bold">تقدم المهارات (من أدلة حقيقية)</h2>
        {dash.skillProgress.length === 0 ? (
          <p className="text-sm text-ink-soft">مفيش بيانات كافية لسه — ابدأ التمارين.</p>
        ) : (
          <ul className="space-y-2">
            {dash.skillProgress.map((s) => (
              <li key={s.skill} className="space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold">{SKILL_LABELS[s.skill]}</span>
                  <span className="text-xs text-ink-soft">
                    {s.percent === null
                      ? s.skill === "writing"
                        ? `${s.attempts} تصحيح — بلا نسبة (بلا تقييم حتمي)`
                        : "بيانات غير كافية"
                      : `${s.percent}% · ${s.attempts} محاولة`}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-emerald-50">
                  <div
                    className="h-2 rounded-full bg-emerald-600"
                    style={{ width: `${s.percent ?? 0}%` }}
                  />
                </div>
                <p className="text-[11px] text-ink-soft">النطاق: {BAND_LABELS[s.band]}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-rule p-4 space-y-2">
        <h2 className="text-base font-bold">المفردات</h2>
        <p className="text-sm text-ink-soft">
          {dash.vocab.due} كارت مستحق المراجعة الآن · {dash.vocab.mastered} متقن من {dash.vocab.total}
        </p>
        <button
          onClick={() => onGo("vocab")}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white"
        >
          ابدأ مراجعة المفردات
        </button>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* تحديد المستوى CEFR                                                            */
/* -------------------------------------------------------------------------- */

function PlacementTab({ onDone }: { onDone: () => void }) {
  const [questions, setQuestions] = useState<ClientPlacementQuestion[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [report, setReport] = useState<CefrPlacementReport | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [goal, setGoal] = useState<LanguageGoal>("general");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch("/api/language-academy/placement", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { questions: ClientPlacementQuestion[] };
      setQuestions(data.questions);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    setSaveFailed(false);
    try {
      const res = await fetch("/api/language-academy/placement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal,
          answers: Object.entries(answers).map(([questionId, choice]) => ({ questionId, choice })),
        }),
      });
      const data = (await res.json()) as {
        report?: CefrPlacementReport;
        saved?: boolean;
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(data?.error?.message ?? "فشل التصحيح");
      if (data.report) setReport(data.report);
      if (data.saved) {
        onDone(); // الحفظ نجح فعلًا ⇒ نحدّث اللوحة
      } else {
        // saved:false ⇒ النتيجة ظاهرة لكن المستوى **مش محفوظ** — نعرض تحذير
        // وزر إعادة محاولة، ومانحدّثش اللوحة وكأن الحفظ نجح.
        setSaveFailed(true);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  if (state === "loading") return <p className="text-sm text-ink-soft">بيحمّل الأسئلة…</p>;
  if (state === "error")
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-soft">تعذّر تحميل الأسئلة.</p>
        <button onClick={load} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">
          إعادة المحاولة
        </button>
      </div>
    );

  if (report) {
    return (
      <div className="space-y-4 rounded-xl border border-rule p-4">
        <h2 className="text-lg font-bold">نتيجتك: {report.levelLabel}</h2>
        <p className="text-sm">
          صحّ {report.correctCount} من {report.totalCount} ({report.percent}%)
        </p>
        <ul className="space-y-1 text-sm">
          {report.byLevel.map((l) => (
            <li key={l.level} className="flex justify-between">
              <span>{l.level}</span>
              <span className={l.passed ? "text-emerald-600 font-bold" : "text-ink-soft"}>
                {l.correct}/{l.total} {l.passed ? "✅" : "—"}
              </span>
            </li>
          ))}
        </ul>
        {saveFailed ? (
          <div className="rounded-lg bg-amber-50 p-3 space-y-2 text-sm">
            <p className="font-bold">⚠️ تعذّر حفظ مستواك — النتيجة ظاهرة بس الإعدادات مش محفوظة.</p>
            <button
              onClick={submit}
              disabled={submitting}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {submitting ? "بيحفظ…" : "إعادة محاولة الحفظ"}
            </button>
          </div>
        ) : (
          <p className="text-sm text-ink-soft">اتحفظ مستواك وهدفك — الخطة الشخصية ظهرت في الرئيسية.</p>
        )}
      </div>
    );
  }

  const answeredCount = Object.keys(answers).length;
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <label className="text-sm font-bold" htmlFor="goal">
          هدفك من تعلم الإنجليزية
        </label>
        <select
          id="goal"
          value={goal}
          onChange={(e) => setGoal(e.target.value as LanguageGoal)}
          className="rounded-lg border border-rule px-3 py-2 text-sm w-full"
        >
          {(Object.keys(LANGUAGE_GOAL_LABELS) as LanguageGoal[]).map((g) => (
            <option key={g} value={g}>
              {LANGUAGE_GOAL_LABELS[g]}
            </option>
          ))}
        </select>
      </div>

      {questions.map((q) => (
        <fieldset key={q.id} className="rounded-xl border border-rule p-4 space-y-2">
          <legend className="text-sm font-bold px-1">
            {q.level} · {q.prompt}
          </legend>
          <div className="grid gap-1">
            {q.options.map((opt, i) => (
              <label key={i} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={q.id}
                  checked={answers[q.id] === i}
                  onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: i }))}
                />
                {opt}
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      {error && <p className="text-sm text-red-600">{error}</p>}
      <button
        onClick={submit}
        disabled={submitting || answeredCount < questions.length}
        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {submitting ? "بيصحّح…" : `صحّح اختباري (${answeredCount}/${questions.length})`}
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* المفردات — Leitner                                                             */
/* -------------------------------------------------------------------------- */

function VocabTab({ level }: { level: CefrLevel | null }) {
  const [cards, setCards] = useState<ClientVocabCard[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [dueOnly, setDueOnly] = useState(true);
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch(`/api/language-academy/vocab${level ? `?level=${level}` : ""}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { cards: ClientVocabCard[] };
      setCards(data.cards);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [level]);

  useEffect(() => {
    void load();
  }, [load]);

  const review = async (card: ClientVocabCard, known: boolean) => {
    setError(null);
    try {
      const res = await fetch("/api/language-academy/vocab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word: card.word, known }),
      });
      if (!res.ok) throw new Error("فشل حفظ المراجعة");
      setFlipped((prev) => ({ ...prev, [card.key]: false }));
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (state === "loading") return <p className="text-sm text-ink-soft">بيحمّل الكروت…</p>;
  if (state === "error")
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-soft">تعذّر تحميل الكروت.</p>
        <button onClick={load} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">
          إعادة المحاولة
        </button>
      </div>
    );

  const visible = dueOnly ? cards.filter((c) => c.due) : cards;
  if (visible.length === 0) {
    return <p className="text-sm text-ink-soft">مفيش كروت مستحقة النهاردة 🎉 — كل المراجعات مؤجلة لوقت لاحق.</p>;
  }

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
        المستحق النهاردة فقط
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="space-y-3">
        {visible.map((card) => (
          <li key={card.key} className="rounded-xl border border-rule p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-base font-bold" dir="ltr">
                {card.word}
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-rule">
                {card.level} · صندوق {card.srs?.box ?? "جديد"}
              </span>
            </div>
            {flipped[card.key] ? (
              <div className="space-y-2">
                <p className="text-sm">{card.translation}</p>
                <p className="text-xs text-ink-soft" dir="ltr">
                  {card.example}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => review(card, true)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    عرفتها ✅
                  </button>
                  <button
                    onClick={() => review(card, false)}
                    className="rounded-lg border border-rule px-3 py-1.5 text-xs font-bold"
                  >
                    معرفتهاش ❌
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setFlipped((prev) => ({ ...prev, [card.key]: true }))}
                className="rounded-lg border border-dashed border-rule px-3 py-1.5 text-xs font-bold"
              >
                اضغط لعرض المعنى
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* التمارين — قواعد / قراءة / استماع (تصحيح حتمي مجاني)                          */
/* -------------------------------------------------------------------------- */

const EXERCISE_SKILLS = ["grammar", "reading", "listening"] as const;

function ExercisesTab({ level }: { level: CefrLevel | null }) {
  const [skill, setSkill] = useState<(typeof EXERCISE_SKILLS)[number]>("grammar");
  const [exercises, setExercises] = useState<ClientLanguageExercise[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [answers, setAnswers] = useState<Record<string, number | string>>({});
  const [results, setResults] = useState<Record<string, { correct: boolean }>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const params = new URLSearchParams({ skill });
      if (level) params.set("level", level);
      const res = await fetch(`/api/language-academy/exercises?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { exercises: ClientLanguageExercise[] };
      setExercises(data.exercises);
      setAnswers({});
      setResults({});
      setState("ready");
    } catch {
      setState("error");
    }
  }, [skill, level]);

  useEffect(() => {
    void load();
  }, [load]);

  const check = async (ex: ClientLanguageExercise) => {
    setError(null);
    const answer = answers[ex.id];
    try {
      const res = await fetch("/api/language-academy/exercises", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          typeof answer === "number" ? { exerciseId: ex.id, choice: answer } : { exerciseId: ex.id, text: answer ?? "" },
        ),
      });
      const data = (await res.json()) as { correct?: boolean; error?: { message?: string } };
      if (!res.ok) throw new Error(data?.error?.message ?? "فشل التصحيح");
      // الرد فيه correct فقط — بلا الإجابة الصحيحة (مفتاح سيرفر-فقط).
      setResults((prev) => ({
        ...prev,
        [ex.id]: { correct: data.correct === true },
      }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {EXERCISE_SKILLS.map((s) => (
          <button
            key={s}
            onClick={() => setSkill(s)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
              skill === s ? "border-emerald-600 bg-emerald-50 text-emerald-700" : "border-rule"
            }`}
          >
            {SKILL_LABELS[s]}
          </button>
        ))}
      </div>

      {state === "loading" && <p className="text-sm text-ink-soft">بيحمّل التمارين…</p>}
      {state === "error" && (
        <div className="space-y-2">
          <p className="text-sm text-ink-soft">تعذّر تحميل التمارين.</p>
          <button onClick={load} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">
            إعادة المحاولة
          </button>
        </div>
      )}
      {state === "ready" && exercises.length === 0 && (
        <p className="text-sm text-ink-soft">مفيش تمارين في القسم ده لمستواك لسه.</p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <ul className="space-y-3">
        {exercises.map((ex) => {
          const result = results[ex.id];
          return (
            <li key={ex.id} className="rounded-xl border border-rule p-4 space-y-2">
              <p className="text-sm font-bold">
                {ex.level} · {ex.prompt}
              </p>
              {ex.passage && (
                <p className="text-sm leading-6 rounded-lg bg-emerald-50 p-2" dir="ltr">
                  {ex.passage}
                </p>
              )}
              {ex.options ? (
                <div className="grid gap-1">
                  {ex.options.map((opt, i) => (
                    <label key={i} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={ex.id}
                        checked={answers[ex.id] === i}
                        onChange={() => setAnswers((prev) => ({ ...prev, [ex.id]: i }))}
                      />
                      {opt}
                    </label>
                  ))}
                </div>
              ) : (
                <input
                  type="text"
                  dir="ltr"
                  value={(answers[ex.id] as string) ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [ex.id]: e.target.value }))}
                  placeholder="اكتب إجابتك بالإنجليزية…"
                  className="rounded-lg border border-rule px-3 py-2 text-sm w-full"
                />
              )}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => check(ex)}
                  disabled={answers[ex.id] === undefined}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                >
                  صحّح
                </button>
                {result && (
                  <span className={result.correct ? "text-emerald-600 text-sm font-bold" : "text-red-600 text-sm"}>
                    {result.correct ? "صح ✅" : "غَلط ❌ — حاول تاني"}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* الكتابة — تصحيح AI (يستهلك كريدت)                                             */
/* -------------------------------------------------------------------------- */

function WritingTab() {
  const [text, setText] = useState("");
  const [correction, setCorrection] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setLoading(true);
    setError(null);
    setCorrection(null);
    try {
      const res = await fetch("/api/language-academy/writing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "فشل التصحيح");
      setCorrection(data.correction as string);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-ink-soft">⚠️ تصحيح الكتابة يستهلك 1 كريدت لكل طلب. التمارين والمفردات مجانة.</p>
      <textarea
        dir="ltr"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        maxLength={2000}
        placeholder="اكتب فقرة بالإنجليزية هنا… (10–2000 حرف)"
        className="rounded-xl border border-rule p-3 text-sm w-full"
      />
      <button
        onClick={submit}
        disabled={loading || text.trim().length < 10}
        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        {loading ? "بيصحّح…" : "صحّح كتابتي (1 كريدت)"}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {correction && (
        <div className="rounded-xl border border-rule p-4 space-y-2">
          <h3 className="text-sm font-bold">التصحيح</h3>
          <div className="text-sm leading-6 whitespace-pre-wrap">{correction}</div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* التحدث — TTS + STT واعيان باللغة + تصحيح حتمي                                 */
/* -------------------------------------------------------------------------- */

function SpeakingTab({ level }: { level: CefrLevel | null }) {
  const [phrases, setPhrases] = useState<ClientSpeakingPhrase[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [transcripts, setTranscripts] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, { score: number; passed: boolean; expected: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [activePhrase, setActivePhrase] = useState<string | null>(null);

  const speak = useSpeak({ lang: "en" });
  const mic = useMic({
    lang: "en",
    onTranscript: (text, isFinal) => {
      if (!isFinal || !activePhrase) return;
      setTranscripts((prev) => ({ ...prev, [activePhrase]: text }));
    },
  });

  const load = useCallback(async () => {
    setState("loading");
    try {
      // GET على الراوت نفسه — /api/language-academy/speaking?level=...
      // (لا مسار فرعي /phrases — الـ GET handler موجود في speaking/route.ts).
      const res = await fetch(`/api/language-academy/speaking${level ? `?level=${level}` : ""}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { phrases: ClientSpeakingPhrase[] };
      setPhrases(data.phrases);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [level]);

  useEffect(() => {
    void load();
  }, [load]);

  const check = async (phrase: ClientSpeakingPhrase) => {
    setError(null);
    const transcript = transcripts[phrase.id] ?? "";
    if (!transcript.trim()) {
      setError("سجّل كلامك أو اكتب التفريغ الأول.");
      return;
    }
    try {
      const res = await fetch("/api/language-academy/speaking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phraseId: phrase.id, transcript }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "فشل التصحيح");
      setResults((prev) => ({
        ...prev,
        [phrase.id]: { score: data.score as number, passed: data.passed as boolean, expected: data.expected as string },
      }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (state === "loading") return <p className="text-sm text-ink-soft">بيحمّل الجمل…</p>;
  if (state === "error")
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-soft">تعذّر تحميل الجمل.</p>
        <button onClick={load} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">
          إعادة المحاولة
        </button>
      </div>
    );

  return (
    <div className="space-y-4">
      <p className="text-xs text-ink-soft">
        اسمع الجملة، سجّل كلامك، ونصحّحلك بمطابقة نصية فورية (مجانة). لو المايك مش مدعوم، اكتب التفريغ يدويًا.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="space-y-3">
        {phrases.map((phrase) => {
          const result = results[phrase.id];
          return (
            <li key={phrase.id} className="rounded-xl border border-rule p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold" dir="ltr">
                  {phrase.text}
                </p>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-rule whitespace-nowrap">
                  {phrase.level}
                </span>
              </div>
              <p className="text-xs text-ink-soft">{phrase.hint}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => speak.speak(phrase.text)}
                  className="rounded-lg border border-rule px-3 py-1.5 text-xs font-bold"
                >
                  {speak.speaking ? "بيقرأ…" : "🔊 اسمع"}
                </button>
                <button
                  onClick={() => {
                    setActivePhrase(phrase.id);
                    if (mic.listening) mic.stop();
                    else mic.start();
                  }}
                  disabled={!mic.supported}
                  className="rounded-lg border border-rule px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                >
                  {mic.listening && activePhrase === phrase.id ? "⏺️ بيستمع…" : "🎙️ سجّل"}
                </button>
              </div>
              {!mic.supported && (
                <input
                  type="text"
                  dir="ltr"
                  value={transcripts[phrase.id] ?? ""}
                  onChange={(e) => setTranscripts((prev) => ({ ...prev, [phrase.id]: e.target.value }))}
                  placeholder="المايك غير مدعوم — اكتب ما قلته هنا"
                  className="rounded-lg border border-rule px-3 py-2 text-sm w-full"
                />
              )}
              {transcripts[phrase.id] && (
                <p className="text-xs text-ink-soft" dir="ltr">
                  تفريغك: {transcripts[phrase.id]}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => check(phrase)}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  صحّح نطقي
                </button>
                {result && (
                  <span className={result.passed ? "text-emerald-600 text-sm font-bold" : "text-red-600 text-sm"}>
                    {result.passed ? `ممتاز ✅ (${Math.round(result.score * 100)}% مطابقة)` : `حاول تاني — مطابقة ${Math.round(result.score * 100)}%`}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
