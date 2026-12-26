"use client";

/* ==========================================================================
   رحلة الاستعداد للامتحان — Wizard سؤال وراء سؤال (Phase 1 + إعادة تصميم)
   --------------------------------------------------------------------------
   بدل فورم طويل، الوكيل بيسأل سؤال واحد في كل خطوة (زي المحادثة):
     ١) ترحيب → ٢) المادة → ٣) موعد الامتحان → ٤) الدرجة المستهدفة
     → ٥) المواضيع (اختياري) → ٦) ربط المصادر (اختياري) → ٧) التشخيص
   ثم شاشة مراجعة الخطة واعتمادها.
   الاستئناف: لو فيه مقترح محفوظ (status=proposed) يفتح على خطة المراجعة
   مباشرة. عقد الـ API وترتيب الأدوار (محتوى → مراجعة → اختبار) ثابت.
   ========================================================================== */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SourceUploader } from "./SourceUploader";
import { GradePicker } from "./GradePicker";
import { normalizeSubjectKey } from "@/lib/final-survival";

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

const KIND_ICON: Record<DayKind, string> = {
  content: "📖",
  review: "🔄",
  quiz: "📝",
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

/* خطوات الأسئلة — سؤال واحد في كل شاشة. */
const QUESTION_STEPS = ["subject", "date", "grade", "topics", "sources", "diagnostic"] as const;
type QuestionStep = (typeof QUESTION_STEPS)[number];

/* اختيارات سريعة للدرجة المستهدفة — ضغطة واحدة تجاوب وتتكبّر. */
export function ExamPrepWizard() {
  const [formStepIndex, setFormStepIndex] = useState(-1); // -1 = شاشة الترحيب
  const [resuming, setResuming] = useState(true);
  const [view, setView] = useState<"form" | "review">("form");

  // بيانات الرحلة
  const [subject, setSubject] = useState("");
  const [examDate, setExamDate] = useState("");
  /** ساعات المذاكرة المتاحة يوميًا — بيضبط توزيع المحاضرات على الأيام. */
  const [studyHoursPerDay, setStudyHoursPerDay] = useState("");
  const [targetGrade, setTargetGrade] = useState("");
  const [topics, setTopics] = useState("");
  const [includeDiagnostic, setIncludeDiagnostic] = useState(true);

  // المصادر — من مساحة الطالب الحقيقية (نفس قراءة ExamGenerator تحت RLS)
  const [documents, setDocuments] = useState<DocumentOption[]>([]);
  const [selectedLectures, setSelectedLectures] = useState<Set<string>>(new Set());
  const [selectedDocuments, setSelectedDocuments] = useState<Set<string>>(new Set());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<PrepPlan | null>(null);
  const [editedTitles, setEditedTitles] = useState<Record<number, string>>({});
  const [approved, setApproved] = useState(false);

  // 🎯 تحديد الامتحان بالكلام الحر — الطالب يكتب وضعه كله مرة واحدة والنظام
  //    يستخرج الحقول (ممنوع التخمين — الناقص بيسأل عنه زي ما هو).
  const [freeText, setFreeText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<{
    fields: { subject: string | null; examDate: string | null; targetGrade: string | null; topics: string | null; lectureCount: number | null };
    missing: string[];
  } | null>(null);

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
          setView("review");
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
  const [allLectures, setAllLectures] = useState<Array<LectureOption & { subject: string | null }>>([]);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const sb = createClient();
        const [lec, doc] = await Promise.all([
          sb
            .from("lectures")
            .select("id, title, subject")
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(50),
          // ⚠️ الملفات من materials — نفس جدول بوابة درس مساحة العمل والرحلة
          //    (جدول documents هو فهرسة الصفحات بس ومعرّفاته مبتفتحش درس).
          sb.from("materials").select("id, title").order("created_at", { ascending: false }).limit(50),
        ]);
        if (!alive) return;
        setAllLectures((lec.data ?? []) as Array<LectureOption & { subject: string | null }>);
        setDocuments((doc.data ?? []) as DocumentOption[]);
      } catch {
        // قراءة المصادر اختيارية.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* فلترة محاضرات المكتبة بالمادة المكتوبة — نفس قاعدة الخريطة والتشخيص:
     مفيش توليد مصادر تلقائي من تسجيلات مش واضح هي دي إيه. */
  const subjectNeedle = normalizeSubjectKey(subject);
  const libraryLectures = useMemo<LectureOption[]>(() => {
    if (!subjectNeedle) return allLectures;
    const matched = allLectures.filter((l) => {
      const s = normalizeSubjectKey(l.subject ?? "");
      return s.length > 0 && (s.includes(subjectNeedle) || subjectNeedle.includes(s));
    });
    return matched;
  }, [allLectures, subjectNeedle]);
  const libraryLecturesUnmatched =
    Boolean(subjectNeedle) && libraryLectures.length === 0 && allLectures.length > 0;
  const lectures = libraryLectures;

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

  /* ── التنقل بين الأسئلة — تحقق لكل سؤال قبل التقدّم ── */
  const currentStep: QuestionStep | "intro" =
    formStepIndex < 0 ? "intro" : QUESTION_STEPS[formStepIndex];

  function stepError(step: QuestionStep): string | null {
    switch (step) {
      case "subject":
        return subject.trim() ? null : "اكتب اسم المادة الأول.";
      case "date":
        return daysCount > 0 ? null : "تاريخ الامتحان لازم يكون من النهاردة لحد ٣٠ يوم.";
      case "grade":
        return targetGrade.trim() ? null : "اختار الدرجة اللي مستهدفها.";
      default:
        return null;
    }
  }

  function nextStep() {
    setError(null);
    const step = currentStep;
    if (step === "intro") {
      setFormStepIndex(0);
      return;
    }
    const problem = stepError(step);
    if (problem) {
      setError(problem);
      return;
    }
    setFormStepIndex((i) => Math.min(i + 1, QUESTION_STEPS.length - 1));
  }

  /* 🎯 فهم الوضع المكتوب حرًا — استخراج الحقول ثم القفز لأول حقل ناقص.
     مفيش تخمين: الناقص بيسأل عنه في خطوته العادية زي ما هو. */
  async function parseFreeText() {
    if (parsing) return;
    setParseError(null);
    setParsed(null);
    setParsing(true);
    try {
      const res = await fetch("/api/exam-prep/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: freeText }),
      });
      const json = await res.json().catch(() => null);
      const data = (json as { success?: boolean; data?: { fields?: unknown; missing?: string[] }; error?: string } | null)?.data;
      if (!json?.success || !data?.fields) {
        setParseError((json as { error?: string } | null)?.error ?? "معرفتش أفهم الوصف — جرب تكتبه بطريقة تانية أو كمّل بالأسئلة عادي.");
        return;
      }
      const f = data.fields as { subject: string | null; examDate: string | null; targetGrade: string | null; topics: string | null; lectureCount: number | null };
      const missing = Array.isArray(data.missing) ? data.missing : [];
      setParsed({ fields: f, missing });
      if (f.subject) setSubject(f.subject);
      if (f.examDate) setExamDate(f.examDate);
      if (f.targetGrade) setTargetGrade(f.targetGrade);
      if (f.topics) setTopics(f.topics);
      // القفز لأول خطوة لسه ناقصة — الأسئلة المحلولة بتتخطى تلقائيًا.
      if (!f.subject) setFormStepIndex(0);
      else if (!f.examDate) setFormStepIndex(1);
      else if (!f.targetGrade) setFormStepIndex(2);
      else if (!f.topics) setFormStepIndex(3);
      else setFormStepIndex(QUESTION_STEPS.length - 1);
    } catch {
      setParseError("حصل خطأ في الاتصال — كمّل بالأسئلة عادي.");
    } finally {
      setParsing(false);
    }
  }

  function prevStep() {
    setError(null);
    setFormStepIndex((i) => Math.max(i - 1, 0));
  }

  /* الدخول بـ Enter — نفس إيقاع المحادثة. */
  function onEnter(e: React.KeyboardEvent, action: () => void) {
    if (e.key === "Enter") {
      e.preventDefault();
      action();
    }
  }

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
          study_hours_per_day:
            studyHoursPerDay.trim() !== ""
              ? Math.min(16, Math.max(1, Number(studyHoursPerDay)))
              : null,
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
      setView("review");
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
      setView("form");
      setFormStepIndex(-1);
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
      <div className="mx-auto max-w-2xl space-y-5 rounded-3xl border border-emerald-500/30 bg-gradient-to-b from-emerald-500/10 to-transparent p-8 text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-500/15 text-3xl">
          🎉
        </div>
        <h2 className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
          خطتك اتفتّلت — يلا نبدأ 💪
        </h2>
        <p className="mx-auto max-w-md text-sm leading-relaxed opacity-80">
          خطة «{plan.subject}» لحد {plan.exam_date} بقت شغالة. هتلاقيها في كارت خطط الامتحان على
          الداشبورد، وتتحدّث تلقائياً لو عملت اختبار تشخيصي حسب نقاط ضعفك.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/dashboard"
            className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
          >
            افتح الداشبورد
          </Link>
          {((plan.exam_plan_days ?? []).some((d) => d.kind === "quiz") ||
            plan.source_text) && (
            <Link
              href="/diagnostic"
              className="rounded-xl border px-4 py-2.5 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10"
            >
              اعمل اختبار تشخيصي الأول
            </Link>
          )}
          <Link
            href="/exams"
            className="rounded-xl border px-4 py-2.5 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10"
          >
            امتحان منفرد
          </Link>
        </div>
      </div>
    );
  }

  /* ── شاشة المراجعة والاعتماد ── */
  if (view === "review" && plan) {
    const days = plan.exam_plan_days ?? [];
    const contentDays = days.filter((d) => d.kind === "content").length;
    const reviewDays = days.filter((d) => d.kind === "review").length;
    const quizDays = days.filter((d) => d.kind === "quiz").length;
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        {/* ملخص الرحلة */}
        <div className="overflow-hidden rounded-3xl border">
          <div className="bg-gradient-to-l from-emerald-600 to-teal-600 px-5 py-4 text-white">
            <h2 className="text-lg font-bold">خطة مقترحة — راجعها قبل ما تتفعّل</h2>
            <p className="mt-1 text-sm opacity-90">
              {days.length} يوم · {contentDays} محتوى · {reviewDays} مراجعة · {quizDays} اختبار
            </p>
          </div>
          <div className="grid grid-cols-2 gap-px bg-black/5 sm:grid-cols-4 dark:bg-white/10">
            {[
              { label: "المادة", value: plan.subject },
              { label: "الامتحان", value: plan.exam_date },
              { label: "الهدف", value: plan.target_grade ?? "—" },
              { label: "الأيام", value: `${days.length}` },
            ].map((s) => (
              <div key={s.label} className="bg-white px-4 py-3 dark:bg-transparent">
                <p className="text-[11px] font-semibold opacity-50">{s.label}</p>
                <p className="truncate text-sm font-bold" title={s.value}>
                  {s.value}
                </p>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs opacity-60">
          تقدر تعدّل عناوين الأيام. ترتيب الأدوار (محتوى → مراجعة → اختبار نهائي) ثابت — ده عقد
          الخطة.
        </p>

        {/* ⚠️ صدق الوقت: محاضرات أكتر من السعة؟ بنبهّك قبل ما تتفعّل الخطة */}
        {(() => {
          const hours = Number(studyHoursPerDay);
          const totalSources = selectedLectures.size + selectedDocuments.size;
          if (!Number.isFinite(hours) || hours <= 0 || totalSources === 0 || contentDays === 0) {
            return null;
          }
          const capacity = contentDays * Math.max(1, Math.round(hours * 2));
          if (totalSources <= capacity) return null;
          return (
            <p className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              ⏰ **محاضراتك ({totalSources}) أكتر من وقتك** — السعة المتاحة {capacity} مصدر على{" "}
              {contentDays} أيام محتوى بساعاتك. هتتقسّم على يومين، وزود ساعات المذاكرة أو شيل
              مصادر أقل أهميّة لو محتاج.
            </p>
          );
        })()}

        <ol className="space-y-2">
          {days.map((day) => (
            <li key={day.day_number} className="rounded-2xl border p-3 transition hover:border-emerald-500/40">
              <div className="flex items-center gap-2">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-black/5 text-xs font-bold dark:bg-white/10">
                  {day.day_number}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_COLOR[day.kind]}`}>
                  {KIND_ICON[day.kind]} {KIND_LABEL[day.kind]}
                </span>
                <span className="ms-auto text-xs opacity-50">{day.study_date}</span>
              </div>
              <input
                className="mt-2 w-full rounded-lg border bg-transparent px-3 py-2 text-sm font-semibold outline-none transition focus:ring-2 focus:ring-emerald-500/40"
                value={editedTitles[day.day_number] ?? day.title}
                onChange={(e) =>
                  setEditedTitles((prev) => ({ ...prev, [day.day_number]: e.target.value }))
                }
                maxLength={120}
                aria-label={`عنوان اليوم ${day.day_number}`}
              />
              {day.description && (
                <p className="mt-1 text-xs leading-relaxed opacity-70">{day.description}</p>
              )}
            </li>
          ))}
        </ol>

        {error && (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="sticky bottom-4 flex flex-wrap items-center gap-3 rounded-2xl border bg-white/95 p-3 shadow-lg backdrop-blur dark:bg-black/80">
          <button
            onClick={() => void approve()}
            disabled={submitting}
            className="flex-1 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting ? "جاري الاعتماد…" : "أوافق على الخطة وابدأ"}
          </button>
          <button
            onClick={() => void discard()}
            disabled={submitting}
            className="rounded-xl border px-4 py-2.5 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
          >
            ارفض وابدأ من الأول
          </button>
        </div>
      </div>
    );
  }

  /* ── رحلة الأسئلة: سؤال واحد في كل شاشة ── */
  const progress =
    formStepIndex < 0 ? 0 : Math.round(((formStepIndex + 1) / QUESTION_STEPS.length) * 100);

  const stepMeta: Record<QuestionStep | "intro", { icon: string; question: string; hint: string }> = {
    intro: {
      icon: "⚡",
      question: "زنقة الفاينل؟ متقلقش.",
      hint: "هسألك كام سؤال سريع عن المادة والامتحان، وبعدها أبني لك خطة يوم-بيوم تراجعها وتعتمدها.",
    },
    subject: {
      icon: "📚",
      question: "إيه المادة اللي عايز ننجزها؟",
      hint: "اكتب اسم المادة زي ما هو عندك في الجدول.",
    },
    date: {
      icon: "📅",
      question: "الامتحان إمتى؟",
      hint: "الخطة بتغطي لحد ٣٠ يوم قبل الامتحان.",
    },
    grade: {
      icon: "🎯",
      question: "مستهدف كام؟",
      hint: "اختار من الجاهز أو اكتب درجتك بنفسك.",
    },
    topics: {
      icon: "🗂️",
      question: "إيه المواضيع أو الفصول؟",
      hint: "اختياري — لو كتبتها الخطة تبقى أدق. لو مش متأكد، تخطّى.",
    },
    sources: {
      icon: "🔗",
      question: "نربط الخطة بمحاضراتك وملفاتك؟",
      hint: "ارفع تسجيل صوتي أو ملف PDF/سلايدات — الاتنين بيتضافوا كتلقائي كمصدر ومستوى في الرحلة. أو اختار من مكتبتك.",
    },
    diagnostic: {
      icon: "🩺",
      question: "نبدأ باختبار تشخيصي؟",
      hint: "يقيس مستواك الحقيقي ويعدّل الخطة حسب نقاط ضعفك.",
    },
  };
  const meta = stepMeta[currentStep];

  return (
    <div className="mx-auto max-w-2xl">
      {/* شريط التقدم */}
      <div className="mb-6">
        <div
          className="h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <div
            className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-teal-400 transition-all duration-300"
            style={{ width: `${Math.max(progress, 3)}%` }}
          />
        </div>
        <p className="mt-2 text-xs font-semibold opacity-50">
          {formStepIndex < 0
            ? "بسم الله — ٦ أسئلة سريعة قدامك"
            : `سؤال ${formStepIndex + 1} من ${QUESTION_STEPS.length}`}
        </p>
      </div>

      {/* بطاقة السؤال */}
      <div
        key={currentStep}
        className="rounded-3xl border bg-white p-6 shadow-sm sm:p-8 dark:bg-transparent"
      >
        <div className="flex items-start gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 text-xl shadow-sm">
            {meta.icon}
          </div>
          <div>
            <h2 className="text-lg font-bold leading-snug sm:text-xl">{meta.question}</h2>
            <p className="mt-1 text-sm leading-relaxed opacity-70">{meta.hint}</p>
          </div>
        </div>

        <div className="mt-6">
          {currentStep === "intro" && (
            <div className="space-y-3">
              <label htmlFor="free-exam-text" className="block text-sm font-semibold">
                او اكتب وضعك كله مرة واحدة بالكلام العادي — وفهمك عليّ:
              </label>
              <textarea
                id="free-exam-text"
                className="min-h-24 w-full rounded-2xl border bg-transparent px-4 py-3.5 text-base outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
                value={freeText}
                onChange={(e) => setFreeText(e.target.value)}
                maxLength={1500}
                placeholder="مثال: امتحان تحليل عند دكتور حامد يوم 15 يناير، عايز 85%، عندي 12 محاضرة وامتحانات سنوات سابقة"
                aria-label="وصف الامتحان بالكلام الحر"
              />
              <button
                type="button"
                onClick={() => void parseFreeText()}
                disabled={parsing || freeText.trim().length < 5}
                className="rounded-xl bg-gradient-to-l from-emerald-500 to-teal-500 px-5 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {parsing ? "بفهم عليك…" : "🎯 فهم عليّ"}
              </button>
              {parseError && (
                <p className="text-sm text-red-600 dark:text-red-400" role="alert">{parseError}</p>
              )}
              {parsed && (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2" role="status">
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400">فهمت منك:</p>
                  <ul className="m-0 list-none space-y-1 p-0 text-sm">
                    {parsed.fields.subject && <li>📚 المادة: <strong>{parsed.fields.subject}</strong></li>}
                    {parsed.fields.examDate && <li>📅 الامتحان: <strong>{parsed.fields.examDate}</strong></li>}
                    {parsed.fields.targetGrade && <li>🎯 المستهدف: <strong>{parsed.fields.targetGrade}</strong></li>}
                    {parsed.fields.topics && <li>🗂️ المواضيع: <strong>{parsed.fields.topics}</strong></li>}
                    {parsed.fields.lectureCount && <li>📖 المحاضرات: <strong>{parsed.fields.lectureCount}</strong></li>}
                  </ul>
                  {parsed.missing.length > 0 && (
                    <p className="text-xs opacity-70">فاضل: {parsed.missing.join("، ")} — هسألك عنهم في الخطوة الجاية.</p>
                  )}
                </div>
              )}
              <p className="text-xs opacity-60">
                مش مكتوب كل حاجة؟ عادي — هكمل أسألك سؤال سؤال على اللي ناقص بس.
              </p>
            </div>
          )}

          {currentStep === "subject" && (
            <input
              autoFocus
              className="w-full rounded-2xl border bg-transparent px-4 py-3.5 text-base font-semibold outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onKeyDown={(e) => onEnter(e, nextStep)}
              maxLength={120}
              placeholder="مثال: الرياضيات — تفاضل وتكامل"
              aria-label="اسم المادة"
            />
          )}

          {currentStep === "date" && (
            <div className="space-y-3">
              <input
                autoFocus
                type="date"
                className="w-full rounded-2xl border bg-transparent px-4 py-3.5 text-base font-semibold outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
                value={examDate}
                min={todayStr()}
                max={maxExamDate()}
                onChange={(e) => setExamDate(e.target.value)}
                aria-label="موعد الامتحان"
              />
              {examDate && daysCount > 0 && (
                <p className="rounded-xl bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  ⏳ فاضل {daysCount} {daysCount === 1 ? "يوم" : "أيام"} على الامتحان — هنقسّمهم
                  لك بالعدل.
                </p>
              )}
              <label className="block">
                <span className="text-sm font-bold">⏰ ساعات المذاكرة المتاحة يوميًا؟ <span className="font-normal opacity-60">(اختياري)</span></span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  inputMode="numeric"
                  className="mt-1.5 w-full rounded-2xl border bg-transparent px-4 py-3 text-base font-semibold outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
                  value={studyHoursPerDay}
                  onChange={(e) => setStudyHoursPerDay(e.target.value)}
                  placeholder="مثال: ٢ — يعني محاضرتين في اليوم"
                  aria-label="ساعات المذاكرة اليومية"
                />
                <span className="mt-1 block text-[11px] opacity-60">
                  بنفترض محاضرة ≈ نصف ساعة. لو محاضراتك أكتر من وقتك، بنقسّمها على يومين ونبهّك في المراجعة.
                </span>
              </label>
            </div>
          )}

          {currentStep === "grade" && (
            <GradePicker value={targetGrade} onChange={setTargetGrade} />
          )}

          {currentStep === "topics" && (
            <textarea
              autoFocus
              className="h-28 w-full rounded-2xl border bg-transparent px-4 py-3 text-sm leading-relaxed outline-none transition focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/30"
              value={topics}
              onChange={(e) => setTopics(e.target.value)}
              onKeyDown={(e) => onEnter(e, nextStep)}
              maxLength={1500}
              placeholder="مثال: النهايات والاتصال، الاشتقاق، تطبيقات الاشتقاق"
              aria-label="المواضيع والفصول"
            />
          )}

          {currentStep === "sources" && (
            <div className="space-y-3">
              <SourceUploader
                subject={subject}
                onUploaded={(source) => {
                  if (source.kind === "audio") {
                    // تسجيل صوتي → محاضرة (مكتبة المحاضرات) — بتتختار تلقائيًا.
                    setAllLectures((prev) =>
                      prev.some((l) => l.id === source.id)
                        ? prev
                        : [{ id: source.id, title: source.title, subject: null }, ...prev],
                    );
                    setSelectedLectures((prev) => {
                      const next = new Set(prev);
                      next.add(source.id);
                      return next;
                    });
                  } else {
                    // ملف PDF/سلايدات/Word → مستند (materials) — بتتختار تلقائيًا.
                    setDocuments((prev) =>
                      prev.some((d) => d.id === source.id) ? prev : [{ id: source.id, title: source.title }, ...prev],
                    );
                    setSelectedDocuments((prev) => {
                      const next = new Set(prev);
                      next.add(source.id);
                      return next;
                    });
                  }
                }}
              />
              {libraryLecturesUnmatched && (
                <p className="rounded-xl bg-amber-500/10 px-4 py-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  مفيش محاضرة في مكتبتك مسجّلة على مادة «{subject.trim()}» — ارفع محاضراتها من
                  الصندوق اللي فوق (صوت أو PDF)، واللي ترفعه هو اللي يبقى مستويات.
                </p>
              )}
              {lectures.length > 0 && (
                <div>
                  <p className="text-xs font-semibold opacity-60">محاضراتك</p>
                  <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                    {lectures.map((lecture) => (
                      <button
                        key={lecture.id}
                        onClick={() => setSelectedLectures((prev) => toggle(prev, lecture.id))}
                        className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition ${
                          selectedLectures.has(lecture.id)
                            ? "border-emerald-500 bg-emerald-500/10 font-semibold shadow-sm"
                            : "opacity-80 hover:border-emerald-500/40"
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
                <div>
                  <p className="text-xs font-semibold opacity-60">ملفاتك</p>
                  <div className="mt-1.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                    {documents.map((doc) => (
                      <button
                        key={doc.id}
                        onClick={() => setSelectedDocuments((prev) => toggle(prev, doc.id))}
                        className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition ${
                          selectedDocuments.has(doc.id)
                            ? "border-emerald-500 bg-emerald-500/10 font-semibold shadow-sm"
                            : "opacity-80 hover:border-emerald-500/40"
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
                <p className="rounded-xl bg-black/5 px-4 py-3 text-xs leading-relaxed opacity-70 dark:bg-white/5">
                  مكتبتك فاضية لسه — ارفع تسجيل محاضرة أو ملف PDF/سلايدات من الصندوق اللي فوق
                  وهتتفقّط تلقائيًا وتتحول لمستوى في الرحلة، أو كمّل من غير مصادر والخطة هتتولد
                  من المواضيع.
                </p>
              )}
              <p className="text-xs font-semibold opacity-70">
                {selectedLectures.size + selectedDocuments.size} مصدر مختار — تقدر تخطّي الخطوة دي.
              </p>
            </div>
          )}

          {currentStep === "diagnostic" && (
            <div className="grid gap-2 sm:grid-cols-2">
              {[
                { yes: true, title: "أيوه، خد مستواي", desc: "اختبار سريع يحدد نقاط ضعفك" },
                { yes: false, title: "لا، ابدأ الخطة على طول", desc: "من غير تشخيص" },
              ].map((opt) => (
                <button
                  key={String(opt.yes)}
                  onClick={() => {
                    setIncludeDiagnostic(opt.yes);
                    setError(null);
                    setFormStepIndex((i) => Math.min(i + 1, QUESTION_STEPS.length - 1));
                  }}
                  className={`rounded-2xl border p-4 text-start transition hover:shadow-sm ${
                    includeDiagnostic === opt.yes
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "hover:border-emerald-500/50"
                  }`}
                >
                  <p className="text-sm font-bold">{opt.title}</p>
                  <p className="mt-0.5 text-xs opacity-60">{opt.desc}</p>
                </button>
              ))}
            </div>
          )}
        </div>

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>

      {/* أزرار التنقل */}
      <div className="mt-5 flex items-center gap-3">
        {formStepIndex > 0 && (
          <button
            onClick={prevStep}
            disabled={submitting}
            className="rounded-xl border px-4 py-3 text-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
          >
            السؤال اللي فات
          </button>
        )}
        {formStepIndex >= 0 && (
          <button
            onClick={() => {
              if (formStepIndex === QUESTION_STEPS.length - 1) void submitForm();
              else nextStep();
            }}
            disabled={submitting}
            className="flex-1 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none sm:px-8"
          >
            {formStepIndex === QUESTION_STEPS.length - 1
              ? submitting
                ? "جاري بناء الخطة…"
                : "ولّد خطة الاستعداد وراجعها"
              : "التالي"}
          </button>
        )}
        {formStepIndex < 0 && (
          <button
            onClick={nextStep}
            className="w-full rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-8 py-4 text-base font-bold text-white shadow-lg transition hover:brightness-110"
          >
            يلا نبدأ ⚡
          </button>
        )}
        {(currentStep === "topics" || currentStep === "sources") && (
          <button
            onClick={() => {
              setError(null);
              setFormStepIndex((i) => Math.min(i + 1, QUESTION_STEPS.length - 1));
            }}
            disabled={submitting}
            className="rounded-xl px-4 py-3 text-sm font-semibold opacity-60 transition hover:opacity-100"
          >
            تخطّي
          </button>
        )}
      </div>
    </div>
  );
}
