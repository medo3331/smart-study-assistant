"use client";

/**
 * WhiteboardSection — قسم «الشرح المرئي على السبورة» جوه تاب افهم.
 *
 * - جلب الدرس المرئي المحفوظ (GET) — أو توليده مرة واحدة (POST) بزر.
 * - الضغط على أي عنصر مرسوم ⇒ برومبت جاهز للـ Tutor عبر القناة الموجودة
 *   (sendTutorPrompt + openDock("tutor")) — من غير أي منطق شات جديد.
 * - التوليد والعرض والصوت كله في Whiteboard — القسم ده ربط بس.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Whiteboard } from "./Whiteboard";
import { readWhiteboardLesson, type DrawElement, type WhiteboardLesson } from "@/lib/lesson/whiteboard/types";
import { layoutWhiteboardLesson } from "@/lib/lesson/whiteboard/layout";
import { exportWhiteboardPdf, exportWhiteboardPng } from "@/lib/lesson/whiteboard/export-whiteboard";
import { downloadWhiteboardVideo } from "@/lib/lesson/whiteboard/export-whiteboard-video";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { useLessonStudio, type NotebookDraft } from "@/app/lesson/[dayId]/studio/LessonStudioProvider";
import AddToNotebookMenu from "@/app/lesson/[dayId]/studio/tools/AddToNotebookMenu";

type LoadState =
  | { kind: "loading" }
  | { kind: "none" } // مفيش درس محفوظ — زر التوليد
  | { kind: "ready"; lesson: WhiteboardLesson }
  | { kind: "error"; message: string };

/** مصدر الشرح — الطالب بيختاره قبل التوليد (مطابق لراوت السبورة). */
type SourceChoice = "lesson" | "lecture" | "text" | "ai";

const SOURCE_OPTIONS: { kind: SourceChoice; label: string; hint: string }[] = [
  { kind: "lesson", label: "📎 ملفات الدرس", hint: "المادة المرفوعة والشرح المحفوظ للدرس" },
  { kind: "lecture", label: "🎙️ محاضرة من مساحة العمل", hint: "تفريغ محاضرة عندك في المنصة" },
  { kind: "text", label: "📝 نص أكتبه", hint: "الصق ملخص أو محتوى الدرس بنفسك" },
  { kind: "ai", label: "🤖 شرح بالذكاء الاصطناعي", hint: "Magic يكتب شرح المدرّس للموضوع من الصفر — أغلى" },
];

type LectureOption = { id: string; title: string; hasTranscript: boolean };

/** لوحة التوليد المفتوحة — المصدر المختار قبل التنفيذ. */
type Pending = { force: boolean; source: SourceChoice; lectureId: string; text: string };

/** 🎛️ تحكيم الطالب قبل التوليد — بيتحقن في البرومبت (صفر تكلفة). */
type Steer = {
  mode: "standard" | "deep";
  depth: "standard" | "quick" | "deep";
  chapters: number | null;
  focus: string;
};
const DEFAULT_STEER: Steer = { mode: "standard", depth: "standard", chapters: null, focus: "" };

const WB_COST = getCreditCost("whiteboard");
const WB_AI_COST = getCreditCost("whiteboard-ai");
const WB_DEEP_COST = getCreditCost("whiteboard-deep");
/** التكلفة حسب النمط والمصدر — المفصّل بيغطي أي مصدر. */
function costFor(steer: Steer): number {
  if (steer.mode === "deep") return WB_DEEP_COST;
  return WB_COST;
}

/** رسالة تفاصيل العملية — التكلفة والباقة بيرجعوا من السيرفر نفسه. */
type OperationNotice = { text: string; tone: "ok" | "warn" };

export function WhiteboardSection({ dayId, topic }: { dayId: string; topic: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [generating, setGenerating] = useState(false);
  /** لوحة تأكيد قبل أي استهلاك — force = إعادة رسم فوق درس موجود. */
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<OperationNotice | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [exporting, setExporting] = useState<"png" | "pdf" | "video" | null>(null);
  /** 🎬 تقدم تصدير الفيديو — رسالة للطالب بدل الانتظار الصامت. */
  const [videoProgress, setVideoProgress] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  /** 🎙️ محاضرات مساحة العمل — بتتجلب أول ما الطالب يفتح اختيار المحاضرة. */
  const [lectureOptions, setLectureOptions] = useState<LectureOption[] | null>(null);
  const [lecturesLoading, setLecturesLoading] = useState(false);
  /** 🎛️ تحكيم الشرح — بيتصفّر مع كل لوحة جديدة. */
  const [steer, setSteer] = useState<Steer>(DEFAULT_STEER);
  const { sendTutorPrompt, openDock } = useLessonStudio();

  /* ── ✏️ حفظ تعديلات السبورة (تحريك/كتابة) — PATCH مع debounce ~600ms ── */
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveLessonRef = useRef<WhiteboardLesson | null>(null);
  const handleUpdateLesson = useCallback(
    (next: WhiteboardLesson) => {
      saveLessonRef.current = next;
      setSaveState("saving");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(async () => {
        const body = saveLessonRef.current;
        if (!body) return;
        try {
          const res = await fetch("/api/lesson/whiteboard", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ dayId, whiteboard: body }),
          });
          setSaveState(res.ok ? "saved" : "error");
          if (res.ok) setTimeout(() => setSaveState("idle"), 2500);
        } catch {
          setSaveState("error");
        }
      }, 600);
    },
    [dayId]
  );
  useEffect(
    () => () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    },
    []
  );

  // جلب المحاضرات عند الطلب (lazy) — من GET الدرس نفسه (lectures + otherLectures).
  useEffect(() => {
    if (pending?.source !== "lecture" || lectureOptions || lecturesLoading) return;
    setLecturesLoading(true);
    fetch(`/api/lesson-content?dayId=${encodeURIComponent(dayId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { lectures?: LectureOption[]; otherLectures?: LectureOption[] }) => {
        const withTranscript = (l: LectureOption) => l.hasTranscript;
        const subject = (data?.lectures ?? []).filter(withTranscript);
        const others = (data?.otherLectures ?? []).filter(withTranscript);
        setLectureOptions([
          ...subject.map((l) => ({ ...l, title: `${l.title} — مادة الدرس` })),
          ...others,
        ]);
      })
      .catch(() => setLectureOptions([]))
      .finally(() => setLecturesLoading(false));
  }, [pending?.source, lectureOptions, lecturesLoading, dayId]);

  const runExport = useCallback(
    async (kind: "png" | "pdf" | "video", lesson: WhiteboardLesson) => {
      if (exporting) return;
      setExporting(kind);
      setExportError(null);
      try {
        if (kind === "png") await exportWhiteboardPng(lesson);
        else if (kind === "pdf") await exportWhiteboardPdf(lesson);
        else {
          const ext = await downloadWhiteboardVideo(lesson, {
            onProgress: (p) =>
              setVideoProgress(
                p.phase === "images"
                  ? "🖼️ بيتجهز الصور…"
                  : `🎬 بيسجل الفيديو… ${Math.round(p.ratio * 100)}%`
              ),
          });
          setVideoProgress(ext === "mp4" ? "✅ الفيديو MP4 اتنزل" : "✅ الفيديو WebM اتنزل (المتصفح مش بيدعم MP4)");
          setTimeout(() => setVideoProgress(null), 4000);
        }
      } catch {
        setVideoProgress(null);
        setExportError(kind === "video" ? "تصدير الفيديو مش مدعوم في المتصفح ده — جرّب كروم." : "التصدير ماقدرش يكمل — جرّب تاني.");
      } finally {
        setExporting(null);
      }
    },
    [exporting]
  );

  useEffect(() => {
    let alive = true;
    fetch(`/api/lesson/whiteboard?dayId=${encodeURIComponent(dayId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { whiteboard?: unknown }) => {
        if (!alive) return;
        const lesson = readWhiteboardLesson(data?.whiteboard);
        setState(lesson ? { kind: "ready", lesson: layoutWhiteboardLesson(lesson) } : { kind: "none" });
      })
      .catch(() => {
        if (alive) setState({ kind: "none" }); // فشل القراءة ⇒ يقدر يولّد عادي
      });
    return () => {
      alive = false;
    };
  }, [dayId]);

  const generate = useCallback(
    async (p: Pending) => {
      if (generating) return;
      setGenerating(true);
      setPending(null);
      setNotice(null);
      // جسم المصدر — مطابق لـ parseWhiteboardSource على السيرفر.
      const source =
        p.source === "lecture"
          ? { kind: "lecture", lectureId: p.lectureId }
          : p.source === "text"
            ? { kind: "text", text: p.text }
            : p.source === "ai"
              ? { kind: "ai", text: p.text }
              : { kind: "lesson" };
      // 🎛️ تحكيم الطالب — بنبته للسيرفر بس لما يكون فيه اختيار فعلي.
      const steerBody =
        steer.mode === "deep" || steer.depth !== "standard" || steer.chapters !== null || steer.focus.trim()
          ? {
              ...(steer.mode === "deep" ? { mode: "deep" } : {}),
              depth: steer.depth,
              ...(steer.chapters !== null ? { chapters: steer.chapters } : {}),
              ...(steer.focus.trim() ? { focus: steer.focus.trim() } : {}),
            }
          : undefined;
      const sourceLabel =
        p.source === "lecture"
          ? "من محاضرة"
          : p.source === "text"
            ? "من نصك"
            : p.source === "ai"
              ? "بشرح الذكاء الاصطناعي"
              : "من ملفات الدرس";
      try {
        const res = await fetch("/api/lesson/whiteboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, force: p.force, source, ...(steerBody ? { steer: steerBody } : {}) }),
        });
        const data = (await res.json().catch(() => null)) as
          | { whiteboard?: unknown; cost?: unknown; tier?: unknown; saved?: unknown; degraded?: unknown; error?: { message?: string } }
          | null;
        const lesson = readWhiteboardLesson(data?.whiteboard);
        if (res.ok && lesson) {
          setState({ kind: "ready", lesson: layoutWhiteboardLesson(lesson) });
          setExpanded(true);
          const cost = typeof data?.cost === "number" ? data.cost : costFor(steer);
          const tier = typeof data?.tier === "string" ? data.tier : null;
          const saved = data?.saved !== false;
          const degraded = data?.degraded === true;
          setNotice({
            text:
              `✅ الشرح المرئي اتولّد ${sourceLabel} — اتحسب ${cost} كريدت` +
              (tier ? ` (باقتك: ${tier === "free" ? "مجانية" : tier})` : "") +
              (saved ? " — العرض والتشغيل مجاني من دلوقتي." : " — تنبيه: الحفظ المؤقت فشل، هيتولد تاني لما تفتح.") +
              // 🛟 Fallback — الخدمة كانت مضغوطة فاتولّد بوضع مضغوط.
              (degraded ? " ⚠️ الخدمة كانت مشغولة — الشرح اتولّد بوضع مضغوط، ولّده تاني لو عايزه مفصّل أكتر." : ""),
            tone: saved && !degraded ? "ok" : "warn",
          });
        } else {
          setState({
            kind: "error",
            message: data?.error?.message ?? "الشرح المرئي ماتولّدش — جرّب تاني.",
          });
          setNotice({ text: "↩️ ماتحسبش أي كريدت — التوليد فشل والاسترجاع تلقائي.", tone: "warn" });
        }
      } catch {
        setState({ kind: "error", message: "حصل خطأ في الاتصال — جرّب تاني." });
      } finally {
        setGenerating(false);
      }
    },
    [dayId, generating, steer]
  );

  /** 📝 شرح السبورة كنوتة — نفس مسار «أضف للنوتة» (معاينة ⇒ موافقة ⇒ إدراج). */
  const whiteboardNoteDraft = useCallback((): NotebookDraft | null => {
    if (state.kind !== "ready") return null;
    const current = state.lesson;
    const body = current.chapters
      .map((ch, i) => {
        const narration = ch.segments.map((s) => s.narration).join(" ");
        const src = ch.source === "lecture" ? " 🎙️ من المحاضرة" : ch.source === "files" ? " 📎 من الملفات" : "";
        return `${i + 1}. ${ch.title}${src}\n${narration}`;
      })
      .join("\n\n")
      .slice(0, 8_000);
    return { title: `🎨 السبورة: ${current.topic}`, body, source: "السبورة التعليمية" };
  }, [state]);

  /** الضغط على عنصر مرسوم ⇒ سؤال جاهز في لوحة الـ Tutor (القناة الموجودة). */
  const askAboutElement = useCallback(    (draw: DrawElement) => {
      const name = draw.label ?? (draw.kind === "text" ? draw.text : null);
      if (name && name.trim()) {
        sendTutorPrompt(
          `على سبورة الشرح المرئي لدرس «${topic}» فيه عنصر مرسوم باسم «${name.trim()}» — اشرحلي إيه هو وعلاقته بباقي الرسمة.`
        );
      } else {
        sendTutorPrompt(
          `على سبورة الشرح المرئي لدرس «${topic}» فيه ${kindName(draw.kind)} — اشرحلي هو بيمثل إيه في الدرس.`
        );
      }
      openDock("tutor");
    },
    [sendTutorPrompt, openDock, topic]
  );

  const lesson = state.kind === "ready" ? state.lesson : null;

  return (
    <section
      dir="rtl"
      aria-label="الشرح المرئي على السبورة"
      className="mt-4 rounded-2xl border border-[var(--rule)] bg-[var(--card-primary)] p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-center gap-1.5 text-[13px] font-extrabold text-ink"
        >
          🎨 السبورة التعليمية
          <span aria-hidden className="text-[11px] text-ink-soft">
            {expanded ? "▾" : "◂"}
          </span>
        </button>
        {lesson?.lectureTitle && (
          <span className="tag tag-quiet text-[10.5px]">🎙️ من محاضرة: {lesson.lectureTitle}</span>
        )}
        <span className="text-[11px] text-ink-soft">شرح مرسوم خطوة بخطوة — بالصوت والتفاعل.</span>
        <div className="ms-auto flex items-center gap-1.5">
          {lesson && (
            <>
              <button
                type="button"
                onClick={() => void runExport("png", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="تنزيل البورد كامل كصورة"
              >
                {exporting === "png" ? "…" : "🖼️ PNG"}
              </button>
              <button
                type="button"
                onClick={() => void runExport("pdf", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="PDF — صفحة لكل فصل"
              >
                {exporting === "pdf" ? "…" : "📄 PDF"}
              </button>
              <button
                type="button"
                onClick={() => void runExport("video", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="فيديو الشرح — بيسجل البورد وهو بيرسم (صامت)"
              >
                {exporting === "video" ? "🎬…" : "🎬 فيديو"}
              </button>
              <button
                type="button"
                onClick={() => setPending({ force: true, source: "lesson", lectureId: "", text: "" })}
                disabled={generating}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="توليد رسمة جديدة — بتحل مكان الحالية"
              >
                ♻️ أعد الرسم
              </button>
            </>
          )}
        </div>
      </div>

      {state.kind === "error" && (
        <p className="mt-2 rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--danger-ink)]">
          {state.message}
        </p>
      )}
      {videoProgress && (
        <p className="mt-2 rounded-lg border border-muted bg-muted/40 px-3 py-2 text-[12px] text-ink-soft" aria-live="polite">
          {videoProgress}
        </p>
      )}
      {exportError && (
        <p className="mt-2 rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--danger-ink)]">
          {exportError}
        </p>
      )}

      {expanded && lesson && (
        <div className="mt-3">
          <Whiteboard
            lesson={lesson}
            dayId={dayId}
            onElementClick={askAboutElement}
            onUpdateLesson={handleUpdateLesson}
          />
          {saveState === "saving" && (
            <p className="mt-1 text-[11px] text-ink-soft" aria-live="polite">
              ✏️ بيتحفظ التعديل…
            </p>
          )}
          {saveState === "saved" && (
            <p className="mt-1 text-[11px] text-[var(--wb-green,#15803D)]" aria-live="polite">
              💾 التعديلات اتحفظت على السبورة
            </p>
          )}
          {saveState === "error" && (
            <p className="mt-1 text-[11px] text-[var(--danger-ink)]" aria-live="polite">
              ⚠️ الحفظ فشل — حاول تعدّل تاني.
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p className="flex-1 text-[11px] text-ink-soft">
              💡 دوس على أي عنصر مرسوم يسأل Magic عنه — ولو مكتوب عليه اسم، هيسأل عنه بالاسم.
            </p>
            <AddToNotebookMenu
              buildDraft={whiteboardNoteDraft}
              convertSource={() => whiteboardNoteDraft()?.body ?? null}
              dayId={dayId}
              label="أضف شرح السبورة للنوتة"
              className="btn btn-quiet text-[11px] px-2.5 py-1.5"
            />
          </div>
        </div>
      )}

      {!expanded && (state.kind === "none" || state.kind === "ready") && (
        <p className="mt-2 text-[11.5px] text-ink-soft">
          {state.kind === "ready"
            ? "الدرس المرئي محفوظ — افتح القسم وشغّله."
            : "ولّد شرح مرئي مرسوم على سبورة — من نفس مادة الدرس."}
        </p>
      )}

      {notice && (
        <p
          className={`mt-2 rounded-lg border px-3 py-2 text-[12px] ${
            notice.tone === "ok"
              ? "border-[var(--rule)] bg-muted text-ink-soft"
              : "border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] text-[var(--danger-ink)]"
          }`}
          aria-live="polite"
        >
          {notice.text}
        </p>
      )}

      {/* ⚠️ لوحة التأكيد — اختيار مصدر الشرح + تفاصيل كل عملية قبل التنفيذ */}
      {pending && !generating && (
        <div
          role="dialog"
          aria-label="تأكيد توليد الشرح المرئي"
          className="mt-2 rounded-xl border border-[var(--wb-bg-edge)] bg-[var(--wb-bg)] p-3"
          dir="rtl"
        >
          <p className="text-[13px] font-extrabold text-[var(--wb-ink)]">
            {pending.force ? "♻️ إعادة رسم الشرح المرئي" : "🎨 توليد الشرح المرئي"}
          </p>

          {/* 🎯 مصدر الشرح — الطالب بيختار قبل ما يولّد */}
          <fieldset className="mt-2">
            <legend className="text-[12px] font-bold text-[var(--wb-ink)]">منين هيشرح الدرس؟</legend>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {SOURCE_OPTIONS.map((opt) => {
                const active = pending.source === opt.kind;
                const disabled = opt.kind === "lesson" && state.kind === "loading";
                return (
                  <button
                    key={opt.kind}
                    type="button"
                    disabled={disabled}
                    onClick={() => setPending({ ...pending, source: opt.kind, lectureId: "", text: "" })}
                    aria-pressed={active}
                    title={opt.hint}
                    className={`rounded-lg border px-2 py-1.5 text-right text-[11.5px] transition-colors disabled:opacity-50 ${
                      active
                        ? "border-[var(--wb-amber,#D97706)] bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_15%,transparent)] font-bold text-[var(--wb-ink)]"
                        : "border-[var(--wb-bg-edge)] text-[var(--wb-ink)] opacity-80 hover:opacity-100"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-[var(--wb-ink)] opacity-70">
              {SOURCE_OPTIONS.find((o) => o.kind === pending.source)?.hint}
            </p>
          </fieldset>

          {/* 🎙️ اختيار المحاضرة من مساحة العمل */}
          {pending.source === "lecture" && (
            <div className="mt-2">
              {lecturesLoading || lectureOptions === null ? (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-70">… بنجيب محاضراتك من مساحة العمل</p>
              ) : lectureOptions.length === 0 ? (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-70">
                  مفيش محاضرات متفصّحة في مساحة عملك — ارفع محاضرة وصدّرها نص أولًا، أو اختار مصدر تاني.
                </p>
              ) : (
                <select
                  value={pending.lectureId}
                  onChange={(e) => setPending({ ...pending, lectureId: e.target.value })}
                  aria-label="اختار المحاضرة"
                  className="w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="">— اختار المحاضرة —</option>
                  {lectureOptions.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* 📝 نص ملصوق */}
          {pending.source === "text" && (
            <textarea
              value={pending.text}
              onChange={(e) => setPending({ ...pending, text: e.target.value })}
              rows={4}
              maxLength={20_000}
              placeholder="الصق أو اكتب محتوى الدرس هنا (40 حرف على الأقل)…"
              aria-label="نص الدرس"
              className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
            />
          )}

          {/* 🤖 تلميح اختياري للشرح بالذكاء الاصطناعي */}
          {pending.source === "ai" && (
            <textarea
              value={pending.text}
              onChange={(e) => setPending({ ...pending, text: e.target.value })}
              rows={2}
              maxLength={2_000}
              placeholder="اختياري: نقط تحب Magic يركز عليها في الشرح…"
              aria-label="نقاط للتركيز"
              className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
            />
          )}

          {/* 🎬 نمط الشرح — عادي أم مفصّل */}
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {(
              [
                { mode: "standard", label: "📚 عادي", hint: "شرح عام مضغوط 2-4 دقايق" },
                { mode: "deep", label: "🎬 شرح مفصّل", hint: "شرح 5+ دقايق — خطوات وأمثلة وأعماق، ويقدر يستهدف جزء بعينه من التركيز" },
              ] as const
            ).map((opt) => {
              const active = steer.mode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => setSteer({ ...steer, mode: opt.mode })}
                  aria-pressed={active}
                  title={opt.hint}
                  className={`rounded-lg border px-2 py-1.5 text-[11.5px] transition-colors ${
                    active
                      ? "border-[var(--wb-amber,#D97706)] bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_15%,transparent)] font-bold text-[var(--wb-ink)]"
                      : "border-[var(--wb-bg-edge)] text-[var(--wb-ink)] opacity-80 hover:opacity-100"
                  }`}
                >
                  {opt.label}
                  <span className="ms-1 text-[10.5px] opacity-70">
                    ({opt.mode === "deep" ? WB_DEEP_COST : WB_COST} كريدت)
                  </span>
                </button>
              );
            })}
          </div>
          {steer.mode === "deep" && (
            <p className="mt-1 text-[11px] text-[var(--wb-ink)] opacity-70">
              💡 اكتب في «تركيز خاص» الجزء اللي عايز شرحه بالتفصيل (مثلاً: الطبقات الجرثومية في الشريحة 4).
            </p>
          )}

          {/* 🎛️ تحكّم في الشرح — اختياري، مطوي افتراضيًا */}
          <details className="mt-2 rounded-lg border border-[var(--wb-bg-edge)] px-2.5 py-1.5">
            <summary className="cursor-pointer text-[12px] font-bold text-[var(--wb-ink)]">
              🎛️ تحكّم إضافي (اختياري)
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-[11.5px] text-[var(--wb-ink)]">
                العمق
                <select
                  value={steer.depth}
                  onChange={(e) => setSteer({ ...steer, depth: e.target.value as Steer["depth"] })}
                  className="mt-0.5 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="quick">⚡ مراجعة سريعة</option>
                  <option value="standard">📚 عادي</option>
                  <option value="deep">🔬 عميق</option>
                </select>
              </label>
              <label className="text-[11.5px] text-[var(--wb-ink)]">
                عدد الفصول
                <select
                  value={steer.chapters ?? ""}
                  onChange={(e) =>
                    setSteer({ ...steer, chapters: e.target.value ? Number(e.target.value) : null })
                  }
                  className="mt-0.5 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="">تلقائي</option>
                  {[3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      {n} فصول
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <input
              type="text"
              value={steer.focus}
              onChange={(e) => setSteer({ ...steer, focus: e.target.value })}
              maxLength={300}
              placeholder="تركيز خاص — مثلاً: ركّز على أسئلة الامتحان في الفصل الأخير"
              aria-label="تركيز خاص"
              className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
            />
          </details>

          <ul className="mt-2 space-y-1 text-[12px] leading-relaxed text-[var(--wb-ink)]">
            <li>
              💳 التوليد: <b>{costFor(steer)} كريدت</b>
              {steer.mode === "deep"
                ? " — شرح مفصّل 5+ دقايق من أي مصدر."
                : pending.source === "ai"
                  ? " — أغلى لأن Magic بيكتب الشرح من الصفر أولًا."
                  : " — مرة واحدة، مهما طال الشرح."}
            </li>
            <li>🔊 الصوت (اختياري): كريدت لكل 500 حرف لكل فصل — أول تشغيل بس، وبعدها مجاني للأبد.</li>
            <li>▶️ التشغيل والرسم والتصدير PNG/PDF: مجاني تمامًا.</li>
            <li>↩️ لو التوليد فشل، الكريدت بيرجع تلقائيًا.</li>
          </ul>
          <p className="mt-1.5 rounded-lg bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_12%,transparent)] px-2.5 py-1.5 text-[11.5px] text-[var(--wb-ink)]">
            ⚠️ تحذير: الميزة متاحة لكل الباقات — الباقات المدفوعة (basic/pro/ultra) مسموحة دايمًا، والباقة المجانية بتستهلك من رصيد الكريدت.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pending.source === "lecture" && !pending.lectureId}
              onClick={() => void generate(pending)}
              className="btn btn-marker text-[12px] px-4 py-2 disabled:opacity-50"
            >
              ✅ أكّد وولّد ({costFor(steer)} كريدت)
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="btn btn-quiet text-[12px] px-3 py-2"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {generating && (
        <p className="mt-2 rounded-lg border border-dashed px-3 py-2 text-[12px] text-ink-soft" aria-live="polite">
          🎨 بنرسم الشرح… ({steer.mode === "deep" ? "نمط مفصّل — ممكن ياخد وقت أطول" : ""} بتحسب{" "}
          {costFor(steer)} كريدت — لو فشل بيرجع لوحده)
        </p>
      )}

      {state.kind !== "ready" && !pending && !generating && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setPending({ force: false, source: "lesson", lectureId: "", text: "" })}
            disabled={state.kind === "loading"}
            className="btn btn-marker text-[12px] px-4 py-2 disabled:opacity-50"
          >
            {state.kind === "loading" ? "…" : "🎨 ولّد الشرح المرئي"}
          </button>
          <p className="mt-1 text-[11px] text-ink-soft">
            قبل التوليد بتختار المصدر: ملفات الدرس، محاضرة من مساحة العمل، نص تكتبه، أو شرح بالذكاء الاصطناعي.
          </p>
        </div>
      )}
    </section>
  );
}

function kindName(kind: DrawElement["kind"]): string {
  switch (kind) {
    case "rect":
      return "صندوق";
    case "ellipse":
      return "شكل دائري";
    case "arrow":
      return "سهم";
    case "line":
      return "خط";
    case "text":
      return "نص";
    case "diamond":
      return "معين قرار";
    case "frame":
      return "إطار تجميع";
    case "curve":
      return "سهم منحني";
    case "icon":
      return "رسمة توضيحية";
    case "image":
      return "صورة من ملفك";
  }
}
