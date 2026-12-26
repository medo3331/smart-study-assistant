"use client";

import { useCallback, useEffect, useState } from "react";

import { AiQuizRunner, type QuizQuestion } from "./AiQuizRunner";
import { SourceUploader } from "@/components/exams/SourceUploader";
import { useDiagnosticSources } from "./useLectureChips";

/* ============================================================================
   🎓 تدريب على نمط الدكتور
   ----------------------------------------------------------------------------
   خطوتان: (١) الصق نص امتحان دكتورك ⇒ Magicly يحلل نمطه (صياغة/صعوبة/تكرار)
   بكريدت واحد. (٢) اختار محاضراتك ⇒ أسئلة **جديدة** بنفس النمط من محتواها
   الحقيقي بكريدت واحد. العقد الحاكم: مفيش وعود بنعرف أسئلة الدكتور الجاية —
   نمط مُحلَّل ومحتوى مُؤسَّس. التصحيح على نفس RPC التشخيص (db/173).
   ========================================================================== */

interface StyleSummary {
  questionTypes: string[];
  difficultyLevel: string;
  phrasingNotes: string[];
  recurringTopics: string[];
  marksDistribution: string | null;
  notes: string | null;
}

interface ProfileChip {
  id: string;
  subjectName: string;
  title: string;
  questionTypes: string[];
  difficultyLevel: string;
  recurringTopics: string[];
  createdAt: string;
}

type Stage = "setup" | "analyzing" | "ready" | "generating" | "quiz";

export function ProfessorStyleFlow({ defaultSubject }: { defaultSubject?: string }) {
  const [stage, setStage] = useState<Stage>("setup");
  const [error, setError] = useState<string | null>(null);

  // الإدخال
  const [subject, setSubject] = useState(defaultSubject ?? "");
  const [title, setTitle] = useState("");
  const [examText, setExamText] = useState("");
  const {
    lectures,
    materials,
    selectedLectures,
    selectedMaterials,
    toggleLecture,
    toggleMaterial,
    addUploaded,
  } = useDiagnosticSources(subject);

  // التحليلات المحفوظة (استخدام سابق)
  const [profiles, setProfiles] = useState<ProfileChip[]>([]);
  const [activeProfile, setActiveProfile] = useState<ProfileChip | null>(null);

  // الجلسة
  const [sessionId, setSessionId] = useState("");
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);

  /* التحليلات السابقة — عشان تعيد التدريب بدون لصق الامتحان تاني. */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/diagnostic/professor/profiles");
        const json = (await res.json().catch(() => null)) as {
          data?: { profiles?: ProfileChip[] };
        } | null;
        if (!alive) return;
        setProfiles(json?.data?.profiles ?? []);
      } catch {
        // القراءة اختيارية.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const pickProfile = useCallback((p: ProfileChip) => {
    setActiveProfile(p);
    setSubject(p.subjectName);
    setError(null);
    setStage("ready");
  }, []);

  async function analyze() {
    if (stage !== "setup") return;
    setError(null);
    if (!subject.trim()) {
      setError("اكتب اسم المادة.");
      return;
    }
    if (examText.trim().length < 50) {
      setError("النص قصير أوي — الصق امتحان حقيقي كامل (٥٠ حرف على الأقل).");
      return;
    }
    setStage("analyzing");
    try {
      const res = await fetch("/api/diagnostic/professor/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subjectName: subject.trim(), title: title.trim(), text: examText }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: { profile: { id: string; subject_name: string; title: string } & { style_summary: StyleSummary }; summary: StyleSummary };
        error?: string;
      } | null;
      if (!res.ok || !json?.success || !json.data) {
        setError(json?.error ?? "تعذر التحليل — جرّب تاني.");
        setStage("setup");
        return;
      }
      const p = json.data.profile;
      setActiveProfile({
        id: p.id,
        subjectName: p.subject_name,
        title: p.title,
        questionTypes: json.data.summary.questionTypes,
        difficultyLevel: json.data.summary.difficultyLevel,
        recurringTopics: json.data.summary.recurringTopics,
        createdAt: "",
      });
      setStage("ready");
    } catch {
      setError("تعذر الاتصال — جرّب تاني.");
      setStage("setup");
    }
  }

  async function train() {
    if (!activeProfile || stage !== "ready") return;
    setError(null);
    if (selectedLectures.size === 0 && selectedMaterials.size === 0) {
      setError("اختار محاضرة أو ملف واحد على الأقل.");
      return;
    }
    setStage("generating");
    try {
      const res = await fetch("/api/diagnostic/professor/train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: activeProfile.id,
          lectureIds: [...selectedLectures],
          documentIds: [...selectedMaterials],
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | { session_id?: string; questions?: QuizQuestion[]; error?: string }
        | null;
      if (!res.ok || !json?.session_id || !Array.isArray(json.questions)) {
        setError(json?.error ?? "تعذر توليد التدريب — جرّب تاني.");
        setStage("ready");
        return;
      }
      setSessionId(json.session_id);
      setQuestions(json.questions);
      setStage("quiz");
    } catch {
      setError("تعذر الاتصال — جرّب تاني.");
      setStage("ready");
    }
  }

  function reset() {
    setStage(activeProfile ? "ready" : "setup");
    setSessionId("");
    setQuestions([]);
    setError(null);
  }

  if (stage === "quiz" && sessionId && questions.length > 0 && activeProfile) {
    return (
      <AiQuizRunner
        sessionId={sessionId}
        questions={questions}
        subject={`${activeProfile.subjectName} — بنمط الدكتور`}
        onReset={reset}
      />
    );
  }

  /* ── جاهز للتدريب: ملخص النمط + اختيار المحاضرات ── */
  if ((stage === "ready" || stage === "generating") && activeProfile) {
    return (
      <div className="space-y-4">
        <div className="rounded-3xl border bg-white p-6 shadow-sm dark:bg-transparent">
          <div className="flex items-start gap-3">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-purple-500 text-xl shadow-sm">
              🎓
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold leading-snug">
                نمط دكتور «{activeProfile.subjectName}» — {activeProfile.title}
              </h3>
              <div className="mt-2 space-y-1 text-xs leading-relaxed">
                <p>
                  <span className="font-semibold opacity-70">أنواع الأسئلة: </span>
                  {activeProfile.questionTypes.join("، ")}
                </p>
                <p>
                  <span className="font-semibold opacity-70">الصعوبة: </span>
                  {activeProfile.difficultyLevel}
                </p>
                {activeProfile.recurringTopics.length > 0 && (
                  <p>
                    <span className="font-semibold opacity-70">مواضيع متكررة: </span>
                    {activeProfile.recurringTopics.join("، ")}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* 📤 رفع مصادر التدريب — تسجيل صوتي أو ملف PDF/سلايدات */}
          <div className="mt-4">
            <SourceUploader onUploaded={addUploaded} subject={subject} />
          </div>

          {lectures.length > 0 || materials.length > 0 ? (
            <div className="mt-4 space-y-3">
              <div>
                <p className="text-xs font-semibold opacity-60">
                  🎙️ المحاضرات ({selectedLectures.size} مختارة) — الأسئلة الجديدة هتتبني من محتواها
                </p>
                <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                  {lectures.map((l) => (
                    <button
                      key={l.id}
                      onClick={() => toggleLecture(l.id)}
                      className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition ${
                        selectedLectures.has(l.id)
                          ? "border-violet-500 bg-violet-500/10 font-semibold shadow-sm"
                          : "opacity-80 hover:border-violet-500/40"
                      }`}
                      title={l.title}
                    >
                      {l.title}
                    </button>
                  ))}
                </div>
              </div>
              {materials.length > 0 && (
                <div>
                  <p className="text-xs font-semibold opacity-60">
                    📄 الملفات ({selectedMaterials.size} مختارة — PDF وسلايدات وWord)
                  </p>
                  <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                    {materials.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => toggleMaterial(m.id)}
                        className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition ${
                          selectedMaterials.has(m.id)
                            ? "border-violet-500 bg-violet-500/10 font-semibold shadow-sm"
                            : "opacity-80 hover:border-violet-500/40"
                        }`}
                        title={m.title}
                      >
                        {m.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="mt-4 rounded-xl bg-black/5 px-4 py-3 text-xs leading-relaxed opacity-70 dark:bg-white/5">
              مفيش مصادر لسه — ارفع محاضرة صوتية أو ملف PDF من صندوق الرفع اللي فوق عشان نبني
              التدريب من محتواها الحقيقي.
            </p>
          )}

          {error && (
            <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </div>

        <button
          onClick={() => void train()}
          disabled={stage === "generating" || lectures.length === 0}
          className="w-full rounded-xl bg-gradient-to-l from-violet-600 to-purple-600 px-8 py-3.5 text-sm font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-60"
        >
          {stage === "generating"
            ? "بيولّد التدريب بنمط دكتورك…"
            : "ولّد تدريب بنفس النمط 🎓 (كريدت واحد)"}
        </button>
        <button
          onClick={() => {
            setActiveProfile(null);
            setStage("setup");
          }}
          className="w-full rounded-xl border px-4 py-2.5 text-sm font-semibold opacity-70 transition hover:opacity-100"
        >
          حلّل امتحان تاني
        </button>
      </div>
    );
  }

  /* ── الإدخال: لصق الامتحان أو اختيار تحليل سابق ── */
  return (
    <div className="space-y-4">
      {profiles.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-semibold opacity-60">
            تحليلاتك المحفوظة — دوس عليها للتدريب مباشرة:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {profiles.map((p) => (
              <button
                key={p.id}
                onClick={() => pickProfile(p)}
                className="max-w-full truncate rounded-full border border-violet-500/40 bg-violet-500/5 px-3 py-1.5 text-xs font-semibold transition hover:bg-violet-500/15"
                title={`${p.subjectName} — ${p.title}`}
              >
                🎓 {p.subjectName} — {p.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-3xl border bg-white p-6 shadow-sm dark:bg-transparent">
        <div className="flex items-start gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-purple-500 text-xl shadow-sm">
            🎓
          </div>
          <div>
            <h3 className="text-lg font-bold leading-snug">تدريب على نمط دكتورك</h3>
            <p className="mt-1.5 text-base leading-relaxed opacity-70">
              الصق نص امتحان قديم من الدكتور — هنحلل نمطه ونولّد تدريبات **جديدة** بنفس
              الصياغة والصعوبة من محاضراتك. (كريدت للتحليل + كريدت لكل تدريب)
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-base font-bold">اسم المادة</span>
            <input
              className="mt-1.5 w-full rounded-2xl border bg-transparent px-4 py-3.5 text-base font-semibold outline-none transition focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/30"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={120}
              placeholder="مثال: التفاضل والتكامل"
            />
          </label>
          <label className="block">
            <span className="text-base font-bold">اسم الورقة (اختياري)</span>
            <input
              className="mt-1.5 w-full rounded-2xl border bg-transparent px-4 py-3.5 text-base font-semibold outline-none transition focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/30"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={160}
              placeholder="مثال: فاينل 2024 — الدكتور أحمد"
            />
          </label>
        </div>

        <label className="mt-3 block">
          <span className="text-base font-bold">نص امتحان الدكتور</span>
          <textarea
            className="mt-1 h-40 w-full rounded-2xl border bg-transparent px-4 py-3 text-sm leading-relaxed outline-none transition focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/30"
            value={examText}
            onChange={(e) => setExamText(e.target.value)}
            maxLength={40000}
            placeholder={'الصق أسئلة الامتحان هنا — مثال:\nس١: اشرح الفرق بين النهاية والاتصال (٥ درجات)\nس٢: حل المسألة التالية...\n...'}
          />
        </label>

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>

      <button
        onClick={() => void analyze()}
        disabled={stage === "analyzing"}
        className="w-full rounded-xl bg-gradient-to-l from-violet-600 to-purple-600 px-8 py-3.5 text-sm font-bold text-white shadow-lg transition hover:brightness-110 disabled:opacity-60"
      >
        {stage === "analyzing" ? "بيحلل نمط الامتحان…" : "حلّل نمط الدكتور 🎓 (كريدت واحد)"}
      </button>
    </div>
  );
}
