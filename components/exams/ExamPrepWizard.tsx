"use client";

/* ==========================================================================
   رحلة الاستعداد للامتحان — Wizard (Phase 1)
   --------------------------------------------------------------------------
   ١) بيانات الرحلة: المادة + موعد الامتحان + الدرجة المستهدفة + المواضيع
      + المصادر (اختياري — من محاضرات ومستندات الطالب الحقيقية).
   ٢) الخطة المقترحة: معاينة + تعديل عناوين الأيام (الأدوار ثابتة).
   ٣) الاعتماد: موافقة الطالب تُفعّل الخطة — أو إلغاء المقترح.
   الاستئناف: لو فيه مقترح محفوظ (status=proposed) يفتح على خطة المراجعة
   مباشرة. الامتحان المنفرد يفضل متاح في /exams كما هو.
   ========================================================================== */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

type DayKind = "content" | "review" | "quiz";

interface PrepDay {
  id?: string;
  day_number: number;
  study_date: string;
  kind: DayKind;
  title: string;
  description: string | null;
  is_done: boolean;
}

interface PrepPlan {
  id: string;
  subject: string;
  exam_date: string;
  source_text: string | null;
  status: "proposed" | "active" | "archived";
  target_grade: string | null;
  exam_plan_days?: PrepDay[];
}

interface LectureOption {
  id: string;
  title: string;
}

interface DocumentOption {
  id: string;
  title: string;
}

const KIND_LABEL: Record<DayKind, string> = {
  content: "محتوى",
  review: "مراجعة",
  quiz: "اختبار",
};

const KIND_COLOR: Record<DayKind, string> = {
  content: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  review: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  quiz: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
};

function todayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function maxExamDate(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 29);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function ExamPrepWizard() {
  const [step, setStep] = useState<"form" | "review">("form");
  const [resuming, setResuming] = useState(true);

  // بيانات الرحلة
  const [subject, setSubject] = useState("");
  const [examDate, setExamDate] = useState("");
  const [targetGrade, setTargetGrade] = useState("");
  const [topics, setTopics] = useState("");
  const [includeDiagnostic, setIncludeDiagnostic] = useState(true);

  // المصادر — من مساحة الطالب الحقيقية (نفس قراءة ExamGenerator تحت RLS)
  const [lectures, setLectures] = useState<LectureOption[]>([]);
  const [documents, setDocuments] = useState<DocumentOption[]>([]);
  const [selectedLectures, setSelectedLectures] = useState<Set<string>>(new Set());
  const [selectedDocuments, setSelectedDocuments] = useState<Set<string>>(new Set());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<PrepPlan | null>(null);
  const [editedTitles, setEditedTitles] = useState<Record<number, string>>({});
  const [approved, setApproved] = useState(false);

  /* الاستئناف: مقترح معلّق؟ → شاشة المراجعة مباشرة. */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/exam-prep");
        const json = await res.json().catch(() => null);
        if (!alive) return;
        const found = (json as { data?: { plan?: PrepPlan | null } } | null)?.data?.plan ?? null;
        if (found && found.status === "proposed") {
          setPlan(found);
          setSubject(found.subject);
          setExamDate(found.exam_date);
          setTargetGrade(found.target_grade ?? "");
          setTopics(found.source_text ?? "");
          setStep("review");
        }
      } catch {
        // لا مقترح محفوظ — بداية عادية.
      } finally {
        if (alive) setResuming(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* قوائم المصادر — best-effort: فشلها مايمنش الرحلة (المواضيع النصية تكفي). */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const sb = createClient();
        const [lec, doc] = await Promise.all([
          sb.from("lectures").select("id, title").order("created_at", { ascending: false }).limit(50),
          sb.from("documents").select("id, title").order("created_at", { ascending: false }).limit(50),
        ]);
        if (!alive) return;
        setLectures((lec.data ?? []) as LectureOption[]);
        setDocuments((doc.data ?? []) as DocumentOption[]);
      } catch {
        // قراءة المصادر اختيارية.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggle = useCallback((set: Set<string>, id: string): Set<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }, []);

  const daysCount = useMemo(() => {
    if (!examDate) return 0;
    const today = todayStr();
    const diff = Math.round((Date.parse(examDate) - Date.parse(today)) / 86_400_000);
    return diff >= 0 && diff < 30 ? diff + 1 : 0;
  }, [examDate]);

  async function submitForm() {
    if (submitting) return;
    setError(null);
    if (!subject.trim()) return setError("اكتب اسم المادة.");
    if (!examDate) return setError("حدد تاريخ الامتحان.");
    if (daysCount === 0) return setError("تاريخ الامتحان لازم يكون من النهاردة لحد ٣٠ يوم.");
    if (!targetGrade.trim()) return setError("حدد الدرجة اللي مستهدفها.");

    setSubmitting(true);
    try {
      const res = await fetch("/api/exam-prep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: subject.trim(),
          exam_date: examDate,
          target_grade: targetGrade.trim(),
          topics: topics.trim(),
          lecture_ids: [...selectedLectures],
          document_ids: [...selectedDocuments],
          include_diagnostic: includeDiagnostic,
        }),
      });
      const json = await res.json().catch(() => null);
      const payload = json as { success?: boolean; error?: string; data?: { plan?: PrepPlan } } | null;
      if (!res.ok || !payload?.success || !payload.data?.plan) {
        setError(payload?.error ?? "حصل خطأ — حاول تاني.");
        return;
      }
      setPlan(payload.data.plan);
      setEditedTitles({});
      setStep("review");
    } catch {
      setError("تعذر الاتصال — حاول تاني.");
    } finally {
      setSubmitting(false);
    }
  }

  async function approve() {
    if (!plan || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const days = Object.entries(editedTitles).map(([dayNumber, title]) => ({
        day_number: Number(dayNumber),
        title,
      }));
      const res = await fetch(`/api/exam-prep/${plan.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(days.length > 0 ? { days } : {}),
      });
      const json = await res.json().catch(() => null);
      const payload = json as { success?: boolean; error?: string; data?: { plan?: PrepPlan } } | null;
      if (!res.ok || !payload?.success) {
        setError(payload?.error ?? "تعذر الاعتماد — حاول تاني.");
        return;
      }
      setApproved(true);
    } catch {
      setError("تعذر الاتصال — حاول تاني.");
    } finally {
      setSubmitting(false);
    }
  }

  async function discard() {
    if (!plan || submitting) return;
    setSubmitting(true);
    try {
      await fetch(`/api/exam-prep/${plan.id}`, { method: "DELETE" });
      setPlan(null);
      setApproved(false);
      setEditedTitles({});
      setStep("form");
    } catch {
      setError("تعذر الإلغاء — حاول تاني.");
    } finally {
      setSubmitting(false);
    }
  }

  if (resuming) {
    return (
      <div className="flex items-center justify-center py-16 text-sm opacity-70">
        جاري تحميل رحلتك…
      </div>
    );
  }

  /* ── شاشة ما بعد الاعتماد ── */
  if (approved && plan) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-6 text-center">
        <h2 className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
          خطتك اتفتّلت — يلا نبدأ 💪
        </h2>
        <p className="text-sm opacity-80">
          خطة «{plan.subject}» لحد {plan.exam_date} بقت شغالة. هتلاقيها في كارت خطط الامتحان على
          الداشبورد، وتتحدّث تلقائياً لو عملت اختبار تشخيصي حسب نقاط ضعفك.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/dashboard"
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            افتح الداشبورد
          </Link>
          {((plan.exam_plan_days ?? []).some((d) => d.kind === "quiz") ||
            plan.source_text) && (
            <Link
              href="/diagnostic"
              className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/10"
            >
              اعمل اختبار تشخيصي الأول
            </Link>
          )}
          <Link
            href="/exams"
            className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/10"
          >
            امتحان منفرد
          </Link>
        </div>
      </div>
    );
  }

  /* ── شاشة المراجعة والاعتماد ── */
  if (step === "review" && plan) {
    const days = plan.exam_plan_days ?? [];
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="rounded-2xl border p-4">
          <h2 className="text-lg font-bold">خطة مقترحة — راجعها قبل ما تتفعّل</h2>
          <p className="mt-1 text-sm opacity-70">
            {plan.subject} · الامتحان {plan.exam_date} · الهدف: {plan.target_grade} ·{" "}
            {days.length} يوم
          </p>
          <p className="mt-1 text-xs opacity-60">
            تقدر تعدّل عناوين الأيام. ترتيب الأدوار (محتوى → مراجعة → اختبار نهائي) ثابت — ده عقد
            الخطة.
          </p>
        </div>

        <ol className="space-y-2">
          {days.map((day) => (
            <li key={day.day_number} className="rounded-xl border p-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold opacity-60">{day.day_number}.</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_COLOR[day.kind]}`}>
                  {KIND_LABEL[day.kind]}
                </span>
                <span className="text-xs opacity-50">{day.study_date}</span>
              </div>
              <input
                className="mt-2 w-full rounded-lg border bg-transparent px-3 py-2 text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-500/40"
                value={editedTitles[day.day_number] ?? day.title}
                onChange={(e) =>
                  setEditedTitles((prev) => ({ ...prev, [day.day_number]: e.target.value }))
                }
                maxLength={120}
                aria-label={`عنوان اليوم ${day.day_number}`}
              />
              <p className="mt-1 text-xs opacity-70">{day.description}</p>
            </li>
          ))}
        </ol>

        {error && <p className="text-sm text-red-500">{error}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => void approve()}
            disabled={submitting}
            className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting ? "جاري الاعتماد…" : "أوافق على الخطة وابدأ"}
          </button>
          <button
            onClick={() => void discard()}
            disabled={submitting}
            className="rounded-lg border px-4 py-2.5 text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
          >
            ارفض وابدأ من الأول
          </button>
        </div>
      </div>
    );
  }

  /* ── شاشة إدخال البيانات ── */
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="rounded-2xl border p-4">
        <h2 className="text-lg font-bold">ابدأ رحلة استعداد للامتحان</h2>
        <p className="mt-1 text-sm opacity-70">
          Magicly هتقسّم المنهج على الأيام المتبقية لحد الامتحان، وتعرض عليك الخطة للموافقة قبل
          تفعيلها — وتعدّلها لاحقاً حسب أدائك.
        </p>
      </div>

      <div className="space-y-3">
        <label className="block">
          <span className="text-sm font-semibold">المادة *</span>
          <input
            className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/40"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={120}
            placeholder="مثال: الرياضيات — تفاضل وتكامل"
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-semibold">موعد الامتحان *</span>
            <input
              type="date"
              className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/40"
              value={examDate}
              min={todayStr()}
              max={maxExamDate()}
              onChange={(e) => setExamDate(e.target.value)}
            />
            <span className="mt-1 block text-xs opacity-60">
              الخطة بتغطي حتى ٣٠ يوم قبل الامتحان.
            </span>
          </label>
          <label className="block">
            <span className="text-sm font-semibold">الدرجة المستهدفة *</span>
            <input
              className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/40"
              value={targetGrade}
              onChange={(e) => setTargetGrade(e.target.value)}
              maxLength={30}
              placeholder="مثال: 95%"
            />
          </label>
        </div>

        <label className="block">
          <span className="text-sm font-semibold">المواضيع / الفصول (اختياري)</span>
          <textarea
            className="mt-1 h-20 w-full rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-emerald-500/40"
            value={topics}
            onChange={(e) => setTopics(e.target.value)}
            maxLength={1500}
            placeholder="مثال: النهايات والاتصال، الاشتقاق، تطبيقات الاشتقاق"
          />
        </label>

        <details className="rounded-xl border p-3">
          <summary className="cursor-pointer text-sm font-semibold">
            اربط مصادرك ({selectedLectures.size + selectedDocuments.size} مختار) — اختياري
          </summary>
          {lectures.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-semibold opacity-60">محاضراتك</p>
              <div className="mt-1 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {lectures.map((lecture) => (
                  <button
                    key={lecture.id}
                    onClick={() => setSelectedLectures((prev) => toggle(prev, lecture.id))}
                    className={`max-w-full truncate rounded-full border px-2.5 py-1 text-xs ${
                      selectedLectures.has(lecture.id)
                        ? "border-emerald-500 bg-emerald-500/10 font-semibold"
                        : "opacity-80"
                    }`}
                    title={lecture.title}
                  >
                    {lecture.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          {documents.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-semibold opacity-60">ملفاتك</p>
              <div className="mt-1 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {documents.map((doc) => (
                  <button
                    key={doc.id}
                    onClick={() => setSelectedDocuments((prev) => toggle(prev, doc.id))}
                    className={`max-w-full truncate rounded-full border px-2.5 py-1 text-xs ${
                      selectedDocuments.has(doc.id)
                        ? "border-emerald-500 bg-emerald-500/10 font-semibold"
                        : "opacity-80"
                    }`}
                    title={doc.title}
                  >
                    {doc.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          {lectures.length === 0 && documents.length === 0 && (
            <p className="mt-2 text-xs opacity-60">
              مفيش محاضرات أو ملفات لسه — الخطة هتتولد من المواضيع، والمصادر تت.link لاحقاً مع
              الامتحانات المولَّدة.
            </p>
          )}
        </details>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeDiagnostic}
            onChange={(e) => setIncludeDiagnostic(e.target.checked)}
            className="size-4 accent-emerald-600"
          />
          اقترح عليّ اختبار تشخيصي بعد الاعتماد (يقيس مستواي الحقيقي ويعدّل الخطة حسب نقاط ضعفي)
        </label>
      </div>

      {error && <p className="text-sm text-red-500">{error}</p>}

      <button
        onClick={() => void submitForm()}
        disabled={submitting}
        className="w-full rounded-lg bg-emerald-600 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {submitting ? "جاري بناء الخطة…" : "ولّد خطة الاستعداد وراجعها"}
      </button>
    </div>
  );
}
