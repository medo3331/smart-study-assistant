"use client";

// components/academy/AcademyDashboard.tsx
//
// Phase 4 — واجهة أكاديمية البرمجة (/programming).
//
// القواعد:
//   - كل البيانات من الـ APIs الموجودة: /api/academy/roadmap و
//     /api/academy/placement و/api/academy/mentor — ولا حالة محلية مخترَعة.
//   - لا نسب تقدم مخترَعة: masteryPercent يعرض من الأدلة الحقيقية فقط،
//     وnull ⇒ «بيانات غير كافية» (نفس عقد lib/skill-mastery-view).
//   - التحميل المتزامن: roadmap + أسئلة التحديد في Promise.all (بلا waterfall).
//   - الممارسة عبر LabPanel الحالي (تمارين المختبر + تلميحاته المتدرجة)،
//     والمدرّس الذكي عبر /api/academy/mentor (تلميحات متدرجة، بلا حل كامل).
//   - حالات loading / empty / error مع زر إعادة المحاولة لكل قسم.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LabPanel } from "@/components/lab/LabPanel";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import type { AcademyRoadmapLesson } from "@/lib/academy/curriculum";
import type { ClientPlacementQuestion } from "@/lib/academy/placement";
import type { PlacementReport } from "@/lib/academy/placement";

/* -------------------------------------------------------------------------- */
/* الأنواع                                                                     */
/* -------------------------------------------------------------------------- */

type LoadState = "loading" | "ready" | "error";

interface RoadmapResponse {
  lessons: AcademyRoadmapLesson[];
  currentLessonId: string;
  masteryItems: { topic: string; band: string; percent: number | null; attempts: number; correct: number; stepKind: string | null }[];
  placementLevel: string | null;
  savedProfile: { level: string; startingLessonId: string | null } | null;
  projects: { id: string; title: string; summary: string; labTopic: string }[];
  totalLessons: number;
}

const BAND_LABELS: Record<string, string> = {
  basics: "أساس",
  weak: "ضعيف",
  reinforce: "تعزيز",
  challenge: "تحدٍّ",
  unknown: "غير معروف",
};

const STATUS_LABELS: Record<AcademyRoadmapLesson["status"], string> = {
  completed: "مكتمل ✅",
  current: "الدرس الحالي ▶",
  upcoming: "قادم",
};

/* -------------------------------------------------------------------------- */
/* المكوّن                                                                    */
/* -------------------------------------------------------------------------- */

export function AcademyDashboard() {
  const [roadmap, setRoadmap] = useState<RoadmapResponse | null>(null);
  const [roadmapState, setRoadmapState] = useState<LoadState>("loading");
  const [questions, setQuestions] = useState<ClientPlacementQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [placementState, setPlacementState] = useState<LoadState>("loading");
  const [report, setReport] = useState<PlacementReport | null>(null);
  const [placementError, setPlacementError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [practiceLesson, setPracticeLesson] = useState<AcademyRoadmapLesson | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);

  const load = useCallback(async () => {
    setRoadmapState("loading");
    setPlacementState("loading");
    setAuthRequired(false);
    // تحميل مستقل بالتوازي — بلا waterfall (vercel async-parallel).
    const [roadmapRes, quizRes] = await Promise.allSettled([
      fetch("/api/academy/roadmap", { cache: "no-store" }),
      fetch("/api/academy/placement", { cache: "no-store" }),
    ]);

    if (roadmapRes.status === "fulfilled") {
      if (roadmapRes.value.status === 401) setAuthRequired(true);
      else if (roadmapRes.value.ok) {
        setRoadmap((await roadmapRes.value.json()) as RoadmapResponse);
        setRoadmapState("ready");
      } else setRoadmapState("error");
    } else setRoadmapState("error");

    if (quizRes.status === "fulfilled" && quizRes.value.ok) {
      const data = (await quizRes.value.json()) as { questions: ClientPlacementQuestion[] };
      setQuestions(data.questions ?? []);
      setPlacementState("ready");
    } else if (quizRes.status === "fulfilled" && quizRes.value.status === 401) {
      setAuthRequired(true);
      setPlacementState("error");
    } else setPlacementState("error");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitPlacement = useCallback(async () => {
    setSubmitting(true);
    setPlacementError(null);
    try {
      const res = await fetch("/api/academy/placement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: Object.entries(answers).map(([questionId, choice]) => ({ questionId, choice })),
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { report?: PlacementReport; saved?: boolean; saveError?: string; error?: { message?: string } }
        | null;
      if (!data?.report) {
        setPlacementError(data?.error?.message || "تعذّر تصحيح إجاباتك — جرب تاني.");
        return;
      }
      // النتيجة الحتمية تُعرض دائمًا — حتى لو فشل الحفظ.
      setReport(data.report);
      if (data.saved === false) {
        // تحذير صريح مع إمكانية الإعادة — ولا reload للـ roadmap.
        setPlacementError("نتيجتك ظاهرة أعلاه، لكن تعذّر حفظها — جرّب «صحّح إجاباتي» مرة أخرى.");
        return;
      }
      // reload الـ roadmap فقط عند saved:true ليعكس المستوى المحفوظ.
      void load();
    } catch {
      setPlacementError("تعذّر الاتصال بالخادم — جرب تاني.");
    } finally {
      setSubmitting(false);
    }
  }, [answers, load]);

  const answeredCount = Object.keys(answers).length;

  if (authRequired) {
    return (
      <div dir="rtl" className="mx-auto max-w-3xl p-6 text-center space-y-3">
        <p className="text-lg font-bold">أكاديمية البرمجة للمشتركين</p>
        <p className="text-sm text-ink-soft">سجّل دخولك أولًا عشان تفتح المسار والتمارين وإتقانك.</p>
        <a href="/login?next=/programming" className="inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white">
          تسجيل الدخول
        </a>
      </div>
    );
  }

  return (
    <div dir="rtl" className="mx-auto max-w-3xl space-y-6 p-4">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold">🐍 أكاديمية البرمجة — Python من الصفر</h1>
          <Link
            href="/lab"
            className="rounded-lg border border-rule px-3 py-1.5 text-xs font-bold text-ink-soft hover:bg-paper-3"
          >
            🧪 افتح مختبر الكود الكامل
          </Link>
        </div>
        <p className="text-sm text-ink-soft">
          مسار متسلسل: المتغيرات ← المدخلات ← الشرطيات ← التكرارات ← الدوال ← القوائم ← مشاريع.
          التمارين تعمل في مختبر الكود، وإتقانك يُحسب من أدلة تنفيذ حقيقية فقط.
        </p>
      </header>

      {/* ── اختبار تحديد المستوى ── */}
      <section className="rounded-xl border border-rule p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">📝 اختبار تحديد المستوى</h2>
          {report && (
            <span className="text-xs font-bold px-2 py-1 rounded-full border border-rule">
              نتيجتك: {report.levelLabel} ({report.percent}%)
            </span>
          )}
        </div>
        {placementState === "loading" && <p className="text-sm text-ink-soft">جاري تحميل الأسئلة…</p>}
        {placementState === "error" && (
          <div className="text-sm space-y-2">
            <p className="text-ink-soft">تعذّر تحميل أسئلة التحديد.</p>
            <button onClick={() => void load()} className="text-emerald-600 font-bold underline">إعادة المحاولة</button>
          </div>
        )}
        {placementState === "ready" && questions.length === 0 && (
          <p className="text-sm text-ink-soft">لا توجد أسئلة متاحة حاليًا.</p>
        )}
        {placementState === "ready" && questions.length > 0 && (
          <>
            <ol className="space-y-3">
              {questions.map((q, qi) => (
                <li key={q.id} className="space-y-1">
                  <p className="text-sm font-bold">{qi + 1}) {q.prompt}</p>
                  <div className="grid gap-1">
                    {q.options.map((opt, oi) => (
                      <label key={oi} className="flex items-center gap-2 text-sm">
                        <input
                          type="radio"
                          name={q.id}
                          checked={answers[q.id] === oi}
                          onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: oi }))}
                        />
                        <code dir="ltr" className="text-xs">{opt}</code>
                      </label>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
            <button
              onClick={() => void submitPlacement()}
              disabled={submitting || answeredCount < questions.length}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {submitting ? "جاري التصحيح…" : `صحّح إجاباتي (${answeredCount}/${questions.length})`}
            </button>
            {placementError && (
              <p role="alert" className="text-sm text-red-600">{placementError}</p>
            )}
            {report && (
              <div className="rounded-lg bg-emerald-50 p-3 text-sm space-y-1">
                <p className="font-bold">مسارك المخصص: ابدأ من «{report.startingLessonId}» — مستوى {report.levelLabel}.</p>
                <p className="text-ink-soft">
                  {report.correctCount} من {report.totalCount} إجابات صحيحة. الإتقان الفعلي يظهر في قسم الإتقان بعد تنفيذ التمارين.
                </p>
              </div>
            )}
          </>
        )}
      </section>

      {/* ── المسار (roadmap) ── */}
      <section className="rounded-xl border border-rule p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold">🗺️ مسارك التعليمي</h2>
          {roadmapState === "ready" && roadmap?.savedProfile && (
            <span className="text-[10px] font-bold px-2 py-1 rounded-full border border-rule whitespace-nowrap">
              مستواك المحفوظ: {roadmap.savedProfile.level}
            </span>
          )}
        </div>
        {roadmapState === "loading" && <p className="text-sm text-ink-soft">جاري تحميل المسار…</p>}
        {roadmapState === "error" && (
          <div className="text-sm space-y-2">
            <p className="text-ink-soft">تعذّر تحميل المسار.</p>
            <button onClick={() => void load()} className="text-emerald-600 font-bold underline">إعادة المحاولة</button>
          </div>
        )}
        {roadmapState === "ready" && roadmap && (
          <ol className="space-y-2">
            {roadmap.lessons.map((lesson) => (
              <li key={lesson.id} className={`rounded-lg border p-3 ${lesson.status === "current" ? "border-emerald-500 bg-emerald-50" : "border-rule"}`}>
                <div className="flex items-center justify-between gap-2">
                  <button
                    className="text-right text-sm font-bold"
                    onClick={() => setExpandedId((prev) => (prev === lesson.id ? null : lesson.id))}
                  >
                    {lesson.seq}. {lesson.title}
                  </button>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-rule whitespace-nowrap">
                    {STATUS_LABELS[lesson.status]}
                  </span>
                </div>
                <p className="text-xs text-ink-soft mt-1">{lesson.summary}</p>
                <p className="text-[11px] text-ink-soft mt-1">
                  الإتقان: {lesson.masteryPercent === null ? "بيانات غير كافية" : `${lesson.masteryPercent}%`}
                </p>
                {expandedId === lesson.id && (
                  <div className="mt-2 space-y-1 text-sm">
                    <ul className="list-disc pr-4 text-xs text-ink-soft">
                      {lesson.objectives.map((o) => <li key={o}>{o}</li>)}
                    </ul>
                    {lesson.content.map((p, i) => <p key={i} className="text-xs leading-6">{p}</p>)}
                    <button
                      onClick={() => setPracticeLesson(lesson)}
                      className="mt-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      🧪 مارسه في المختبر
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* ── الممارسة: المختبر + المدرّس الذكي ── */}
      {practiceLesson && (
        <section className="rounded-xl border border-rule p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">🧪 ممارسة: {practiceLesson.title}</h2>
            <button onClick={() => setPracticeLesson(null)} className="text-xs text-ink-soft underline">إغلاق</button>
          </div>
          <LabPanel
            topic={practiceLesson.labTopic}
            language={practiceLesson.language}
            title={practiceLesson.title}
            brief={practiceLesson.summary}
            compact
          />
          <MentorBox topic={practiceLesson.topicKey} />
        </section>
      )}

      {/* ── المشاريع ── */}
      {roadmapState === "ready" && roadmap && roadmap.projects.length > 0 && (
        <section className="rounded-xl border border-rule p-4 space-y-2">
          <h2 className="text-base font-bold">🚀 مشاريع وتحدّيات</h2>
          <ul className="space-y-2">
            {roadmap.projects.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  <span className="font-bold">{p.title}</span>
                  <span className="text-ink-soft text-xs block">{p.summary}</span>
                </span>
                <button
                  onClick={() => {
                    const lesson = roadmap.lessons.find((l) => l.id === p.id);
                    if (lesson) setPracticeLesson(lesson);
                  }}
                  className="rounded-lg border border-rule px-3 py-1 text-xs font-bold whitespace-nowrap"
                >
                  افتح التمرين
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── الإتقان الحقيقي ── */}
      <section className="rounded-xl border border-rule p-4 space-y-3">
        <h2 className="text-base font-bold">🧠 إتقانك (من أدلة تنفيذ حقيقية)</h2>
        {roadmapState === "loading" && <p className="text-sm text-ink-soft">جاري تحميل الإتقان…</p>}
        {roadmapState === "ready" && roadmap && roadmap.masteryItems.length === 0 && (
          <p className="text-sm text-ink-soft">
            لسه مفيش أدلة إتقان — نفّذ أول تمرين في المختبر وهيظهر تقدمك هنا تلقائيًا.
          </p>
        )}
        {roadmapState === "ready" && roadmap && roadmap.masteryItems.length > 0 && (
          <ul className="space-y-1">
            {roadmap.masteryItems.map((m) => (
              <li key={m.topic} className="flex items-center justify-between text-sm">
                <span>{m.topic} <span className="text-xs text-ink-soft">({BAND_LABELS[m.band] ?? m.band})</span></span>
                <span className="font-bold">{m.percent === null ? "بيانات غير كافية" : `${m.percent}%`}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* مدرّس تصحيح الأخطاء (AI)                                                    */
/* -------------------------------------------------------------------------- */

function MentorBox({ topic }: { topic: string }) {
  const [code, setCode] = useState("");
  const [errorOutput, setErrorOutput] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>("ready");

  const ask = useCallback(async () => {
    if (!code.trim()) return;
    setState("loading");
    setHint(null);
    try {
      const res = await fetch("/api/academy/mentor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, errorOutput: errorOutput || undefined, topic }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setState("error");
        return;
      }
      setHint(typeof data?.hint === "string" ? data.hint : null);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [code, errorOutput, topic]);

  return (
    <div className="rounded-lg border border-dashed border-rule p-3 space-y-2">
      <p className="text-sm font-bold">🤖 مدرّس تصحيح الأخطاء</p>
      <p className="text-[11px] text-ink-soft">
        الصق كودك (وخطأ التشغيل لو ظهرت) — يعطيك تلميحًا متدرجًا وسؤالًا توجيهيًا، وليس الحل الكامل.
      </p>
      <p className="text-[11px] font-bold text-ink-soft">
        تكلفة كل تلميح: {getCreditCost("lab-hint")} كريدت.
      </p>
      <textarea
        dir="ltr"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="كودك هنا…"
        rows={5}
        className="w-full rounded-lg border border-rule p-2 text-xs font-mono"
      />
      <textarea
        dir="ltr"
        value={errorOutput}
        onChange={(e) => setErrorOutput(e.target.value)}
        placeholder="رسالة الخطأ أو output التشغيل (اختياري)…"
        rows={2}
        className="w-full rounded-lg border border-rule p-2 text-xs font-mono"
      />
      <button
        onClick={() => void ask()}
        disabled={state === "loading" || !code.trim()}
        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
      >
        {state === "loading" ? "جاري التفكير…" : "اطلب تلميحًا"}
      </button>
      {state === "error" && <p className="text-xs text-red-600">تعذّر الحصول على تلميح — جرب تاني.</p>}
      {hint && <p className="text-sm leading-6 rounded-lg bg-emerald-50 p-2">{hint}</p>}
    </div>
  );
}
