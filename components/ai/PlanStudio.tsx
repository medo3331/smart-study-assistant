"use client";
/* eslint-disable @next/next/no-img-element -- الصورة المولدة بتيجي من مزوّد خارجي (URL/بيس64) فمش مناسبة لـ next/image */
/**
 * PlanStudio — إنشاء خطط المذاكرة في استوديو ماجيكلي
 *
 * فورم كامل (نوع الخطة، المادة، تاريخ الامتحان، الوقت اليومي، المستوى)
 * → /api/ai/study-plan يولّد الخطة المنظمة ويحفظها في السجل.
 * بعد التوليد: تصدير PDF/Word، خريطة ذهنية من محتوى الخطة، وصورة توضيحية.
 * السجل بيتجاب من نفس الراوت (GET) — الخطط محفوظة على الحساب.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  CalendarDays,
  Download,
  FolderDown,
  ImageIcon,
  LoaderCircle,
  MessageCircle,
  Network,
  Sparkles,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { DiagramCanvas } from "./DiagramCanvas";

type PlanType = "weekly" | "exam_review" | "mastery";
type FileType = "pdf" | "docx";

interface PlanTask {
  subject?: string;
  topic?: string;
  duration_minutes?: number;
  priority?: string;
}
interface PlanDay {
  day?: string;
  focus?: string;
  tasks?: PlanTask[];
}
interface PlanData {
  overview?: string;
  daily_schedule?: PlanDay[];
  tips?: string[];
}
interface StudyPlan {
  id: string;
  title: string;
  plan_type: PlanType;
  subject: string | null;
  exam_date: string | null;
  plan_data: PlanData;
  created_at: string;
}

const PLAN_TYPES: Array<{ value: PlanType; label: string }> = [
  { value: "weekly", label: "🗓️ مذاكرة أسبوعية" },
  { value: "exam_review", label: "⏰ مراجعة قبل امتحان" },
  { value: "mastery", label: "🏆 إتقان مادة" },
];

const DAILY_MINUTES = [
  { value: "60", label: "ساعة يوميًا" },
  { value: "120", label: "ساعتين يوميًا" },
  { value: "180", label: "3 ساعات يوميًا" },
  { value: "240", label: "4+ ساعات يوميًا" },
];

const LEVELS = ["ضعيف", "متوسط", "جيد", "متميز"];

const PLAN_TYPE_AR: Record<PlanType, string> = {
  weekly: "خطة مذاكرة أسبوعية",
  exam_review: "خطة مراجعة قبل امتحان",
  mastery: "خطة إتقان مادة",
};

const PRIORITY_COLOR: Record<string, string> = {
  عالية: "text-red-300 border-red-500/40 bg-red-950/30",
  متوسطة: "text-amber-300 border-amber-500/40 bg-amber-950/30",
  منخفضة: "text-emerald-300 border-emerald-500/40 bg-emerald-950/30",
};

export function PlanStudio() {
  // الفورم
  const [planType, setPlanType] = useState<PlanType>("weekly");
  const [subject, setSubject] = useState("");
  const [examDate, setExamDate] = useState("");
  const [dailyMinutes, setDailyMinutes] = useState("120");
  const [level, setLevel] = useState("");
  const [notes, setNotes] = useState("");

  // التوليد والنتيجة
  const [loading, setLoading] = useState(false);
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [error, setError] = useState<string | null>(null);

  // التصدير والأدوات
  const [exporting, setExporting] = useState<FileType | null>(null);
  const [diagram, setDiagram] = useState<{ result: { mermaidCode: string; title: string; type: string } | null; error: string | null; loading: boolean } | null>(null);
  const [image, setImage] = useState<{ url: string | null; error: string | null; loading: boolean } | null>(null);

  // السجل
  const [history, setHistory] = useState<StudyPlan[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [showHistory, setShowHistory] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/ai/study-plan");
      const data = await res.json().catch(() => null);
      if (res.ok) setHistory(data?.plans ?? []);
    } catch {
      // السجل فشل — مش بيقف التوليد
    }
  }, []);

  // التحميل الأول — setState جوه callback مش جسم الـ effect مباشرة
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/study-plan")
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.plans) setHistory(d.plans);
      })
      .catch(() => {
        // السجل فشل — مش بيقف التوليد
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const generate = async () => {
    if (subject.trim().length < 2 || loading) return;
    setLoading(true);
    setError(null);
    setPlan(null);
    setDiagram(null);
    setImage(null);
    try {
      const res = await fetch("/api/ai/study-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planType,
          subject: subject.trim(),
          examDate: planType === "exam_review" ? examDate : undefined,
          dailyMinutes: Number(dailyMinutes) || undefined,
          level: level || undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "تعذّر إنشاء الخطة. حاول مرة تانية.");
      }
      setPlan(data.plan as StudyPlan);
      void loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر إنشاء الخطة.");
    } finally {
      setLoading(false);
    }
  };

  const exportPlan = async (format: FileType) => {
    if (!plan || exporting) return;
    setExporting(format);
    setError(null);
    try {
      const res = await fetch("/api/ai/study-plan/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planData: plan.plan_data, title: plan.title, subject: plan.subject ?? undefined, format }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? "تعذّر تصدير الخطة.");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const star = /filename\*=UTF-8''([^;]+)/.exec(disposition);
      const filename = star?.[1] ? decodeURIComponent(star[1]) : `${plan.title}.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تصدير الخطة.");
    } finally {
      setExporting(null);
    }
  };

  /** أول محورين من الخطة كوصف للمخطط/الصورة. */
  const planDigest = (p: StudyPlan): string => {
    const days = (p.plan_data.daily_schedule ?? []).slice(0, 2);
    const topics = days.flatMap((d) => (d.tasks ?? []).map((t) => t.topic ?? "").filter(Boolean));
    return [p.subject, ...topics].filter(Boolean).join(" — ").slice(0, 280);
  };

  const generateDiagram = async () => {
    if (!plan || diagram?.loading) return;
    setDiagram({ result: null, error: null, loading: true });
    try {
      const res = await fetch("/api/ai/diagram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: planDigest(plan),
          type: "mindmap",
          subject: plan.subject ?? undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message ?? "تعذّر توليد المخطط.");
      setDiagram({ result: { mermaidCode: data.mermaidCode, title: data.title, type: data.type }, error: null, loading: false });
    } catch (err) {
      setDiagram({ result: null, error: err instanceof Error ? err.message : "تعذّر توليد المخطط.", loading: false });
    }
  };

  const generateImage = async () => {
    if (!plan || image?.loading) return;
    setImage({ url: null, error: null, loading: true });
    try {
      const res = await fetch("/api/ai/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: `إنفوجرافيك تعليمي مرتب يلخص خطة مذاكرة: ${planDigest(plan)}`,
          subject: plan.subject ?? undefined,
          style: "infographic",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          data?.error?.message ??
            (res.status === 402 ? "توليد الصور محتاج باقة Premium أو خلص حدك اليومي." : "تعذّر توليد الصورة.")
        );
      }
      setImage({ url: data.url as string, error: null, loading: false });
    } catch (err) {
      setImage({ url: null, error: err instanceof Error ? err.message : "تعذّر توليد الصورة.", loading: false });
    }
  };

  const deletePlan = async (id: string) => {
    if (!confirm("متأكد عايز تحذف الخطة دي؟")) return;
    try {
      const res = await fetch(`/api/ai/study-plan?id=${id}`, { method: "DELETE" });
      if (res.ok) {
        setHistory((h) => h.filter((p) => p.id !== id));
        if (plan?.id === id) setPlan(null);
      }
    } catch {
      // تجاهل — السجل هيتحدث في المرة الجاية
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* ─── الفورم ─── */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div>
          <label className="block text-xs font-bold text-slate-300 mb-2">🗓️ عايز خطة إيه؟</label>
          <div className="flex flex-wrap gap-2">
            {PLAN_TYPES.map((t) => (
              <button
                key={t.value}
                onClick={() => setPlanType(t.value)}
                type="button"
                className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
                  planType === t.value
                    ? "bg-gradient-to-l from-purple-600 to-fuchsia-600 text-white"
                    : "border border-slate-700 bg-slate-800/60 text-slate-300 hover:bg-slate-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <div className="col-span-2 md:col-span-1">
            <label className="block text-xs text-slate-400 mb-1">المادة</label>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={120}
              placeholder="فيزياء، رياضيات..."
              className="w-full rounded-xl bg-slate-950/70 border border-slate-700 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/60"
            />
          </div>
          {planType === "exam_review" && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-3.5 w-3.5" /> تاريخ الامتحان
                </span>
              </label>
              <input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full rounded-xl bg-slate-950/70 border border-slate-700 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-purple-500/60"
              />
            </div>
          )}
          <div>
            <label className="block text-xs text-slate-400 mb-1">الوقت المتاح</label>
            <select
              value={dailyMinutes}
              onChange={(e) => setDailyMinutes(e.target.value)}
              className="w-full rounded-xl bg-slate-950/70 border border-slate-700 px-2 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-purple-500/60"
            >
              {DAILY_MINUTES.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">مستواك في المادة</label>
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="w-full rounded-xl bg-slate-950/70 border border-slate-700 px-2 py-2 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-purple-500/60"
            >
              <option value="">عام</option>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">مواضيع ضعيفة أو ملاحظات (اختياري)</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="مثال: بيّنلي صعب في قوانين نيوتن، وعندي واجب تسليم يوم الأربعاء..."
            className="w-full rounded-xl bg-slate-950/70 border border-slate-700 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/60"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-950/30 px-3 py-2.5 text-xs text-red-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            {error}
          </div>
        )}

        <button
          onClick={generate}
          disabled={loading || subject.trim().length < 2 || (planType === "exam_review" && !examDate)}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-purple-600 to-fuchsia-600 px-4 py-3 text-sm font-bold text-white transition-opacity disabled:opacity-50 hover:opacity-90"
          type="button"
        >
          {loading ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" />
              بيتخطط جدولك... (ممكن ياخد دقيقة)
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              ولّد الخطة
            </>
          )}
        </button>
      </div>

      {/* ─── الخطة المتولدة ─── */}
      {plan && <PlanView plan={plan} exporting={exporting} onExport={exportPlan} onDiagram={generateDiagram} onImage={generateImage} diagram={diagram} image={image} />}

      {/* ─── السجل ─── */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <button
          onClick={() => setShowHistory((s) => !s)}
          className="flex w-full items-center justify-between text-sm font-bold text-slate-200"
          type="button"
        >
          <span>📚 خططك المحفوظة {history.length > 0 && `(${history.length})`}</span>
          <span className="text-xs text-slate-500">{showHistory ? "إخفاء ▲" : "عرض ▼"}</span>
        </button>
        {showHistory && (
          <div className="mt-3 space-y-2">
            {historyLoading ? (
              <p className="text-xs text-slate-500">جاري التحميل...</p>
            ) : history.length === 0 ? (
              <p className="text-xs text-slate-500">مفيش خطط محفوظة — أول خطة هتظهر هنا.</p>
            ) : (
              history.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5"
                >
                  <button onClick={() => setPlan(p)} className="min-w-0 flex-1 text-right" type="button">
                    <p className="truncate text-xs font-bold text-slate-200">{p.title}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(p.created_at).toLocaleDateString("ar-EG")} — {PLAN_TYPE_AR[p.plan_type] ?? p.plan_type}
                    </p>
                  </button>
                  <button
                    onClick={() => void deletePlan(p.id)}
                    className="shrink-0 rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-slate-400 hover:border-red-500/50 hover:text-red-300 transition-colors"
                    aria-label="حذف الخطة"
                    type="button"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── عرض الخطة ─── */
function PlanView({
  plan,
  exporting,
  onExport,
  onDiagram,
  onImage,
  diagram,
  image,
}: {
  plan: StudyPlan;
  exporting: FileType | null;
  onExport: (f: FileType) => void;
  onDiagram: () => void;
  onImage: () => void;
  diagram: { result: { mermaidCode: string; title: string; type: string } | null; error: string | null; loading: boolean } | null;
  image: { url: string | null; error: string | null; loading: boolean } | null;
}) {
  const days = plan.plan_data.daily_schedule ?? [];
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-purple-500/30 bg-slate-900/70 p-5 space-y-4">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-purple-300">{plan.title}</h3>
            {plan.plan_data.overview && (
              <p className="mt-1 text-xs leading-relaxed text-slate-300">{plan.plan_data.overview}</p>
            )}
          </div>
        </div>

        {/* أدوات ما بعد التوليد */}
        <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-3">
          <button
            onClick={() => onExport("pdf")}
            disabled={exporting !== null}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 transition-colors disabled:opacity-50"
            type="button"
          >
            {exporting === "pdf" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            PDF
          </button>
          <button
            onClick={() => onExport("docx")}
            disabled={exporting !== null}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 transition-colors disabled:opacity-50"
            type="button"
          >
            {exporting === "docx" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Word
          </button>
          <button
            onClick={onDiagram}
            disabled={diagram?.loading}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 transition-colors disabled:opacity-50"
            type="button"
          >
            {diagram?.loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Network className="h-3.5 w-3.5" />}
            خريطة ذهنية من الخطة
          </button>
          <button
            onClick={onImage}
            disabled={image?.loading}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700 transition-colors disabled:opacity-50"
            type="button"
          >
            {image?.loading ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5" />}
            صورة توضيحية
          </button>
          {/* متابعة ماجيك المرشد — رسالة جاهزة في الشات الموحد (من غير كلمات
              تشغّل مولّد خطة جديد في الشات — الخطة دي اصلاً جاهزة). */}
          <a
            href={`/chat?q=${encodeURIComponent(`جهزت لي ترتيب مذاكرة على ${plan.subject || "مادتي"} في استوديو ماجيكلي — اتابع معي الالتزام بيه يوم بيوم وذكّرني بأولوية النهاردة.`)}`}
            className="flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-950/40 px-3 py-1.5 text-xs font-bold text-purple-200 hover:bg-purple-900/50 transition-colors"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            اتابع مع ماجيك
          </a>
        </div>

        {diagram?.error && (
          <p className="rounded-xl border border-red-500/30 bg-red-950/30 px-3 py-2 text-xs text-red-300">{diagram.error}</p>
        )}
        {diagram?.result && (
          <DiagramCanvas code={diagram.result.mermaidCode} type={diagram.result.type} title={diagram.result.title} />
        )}
        {image?.error && (
          <p className="rounded-xl border border-red-500/30 bg-red-950/30 px-3 py-2 text-xs text-red-300">{image.error}</p>
        )}
        {image?.url && (
          <img src={image.url} alt="إنفوجرافيك الخطة" className="w-full rounded-xl border border-slate-700" />
        )}
      </div>

      {/* أيام الخطة */}
      <div className="space-y-3">
        {days.map((d, i) => (
          <div key={i} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <h4 className="text-sm font-bold text-slate-100">{d.day || `اليوم ${i + 1}`}</h4>
              {d.focus && <p className="text-[11px] text-purple-300">{d.focus}</p>}
            </div>
            <ul className="mt-2.5 space-y-2">
              {(d.tasks ?? []).map((t, j) => (
                <li key={j} className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-200">{t.topic || "مهمة مذاكرة"}</p>
                    {t.subject && <p className="text-[11px] text-slate-500">{t.subject}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {t.duration_minutes ? <span className="text-[11px] text-slate-400">{t.duration_minutes} د</span> : null}
                    {t.priority && (
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${PRIORITY_COLOR[t.priority] ?? "border-slate-700 text-slate-400"}`}>
                        {t.priority}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* نصائح */}
      {(plan.plan_data.tips ?? []).length > 0 && (
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-950/20 p-4">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-emerald-300">
            <FolderDown className="h-3.5 w-3.5" /> نصايح للتنفيذ
          </p>
          <ul className="space-y-1.5">
            {(plan.plan_data.tips ?? []).map((tip, i) => (
              <li key={i} className="text-xs leading-relaxed text-slate-300">• {tip}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
