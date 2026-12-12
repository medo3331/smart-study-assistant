"use client";

/**
 * WhiteboardSection — قسم «الشرح المرئي على السبورة» جوه تاب افهم.
 *
 * - جلب الدرس المرئي المحفوظ (GET) — أو توليده مرة واحدة (POST) بزر.
 * - الضغط على أي عنصر مرسوم ⇒ برومبت جاهز للـ Tutor عبر القناة الموجودة
 *   (sendTutorPrompt + openDock("tutor")) — من غير أي منطق شات جديد.
 * - التوليد والعرض والصوت كله في Whiteboard — القسم ده ربط بس.
 */

import { useCallback, useEffect, useState } from "react";
import { Whiteboard } from "./Whiteboard";
import { readWhiteboardLesson, type DrawElement, type WhiteboardLesson } from "@/lib/lesson/whiteboard/types";
import { layoutWhiteboardLesson } from "@/lib/lesson/whiteboard/layout";
import { exportWhiteboardPdf, exportWhiteboardPng } from "@/lib/lesson/whiteboard/export-whiteboard";
import { useLessonStudio, type NotebookDraft } from "@/app/lesson/[dayId]/studio/LessonStudioProvider";
import AddToNotebookMenu from "@/app/lesson/[dayId]/studio/tools/AddToNotebookMenu";

type LoadState =
  | { kind: "loading" }
  | { kind: "none" } // مفيش درس محفوظ — زر التوليد
  | { kind: "ready"; lesson: WhiteboardLesson }
  | { kind: "error"; message: string };

export function WhiteboardSection({ dayId, topic }: { dayId: string; topic: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [generating, setGenerating] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [exporting, setExporting] = useState<"png" | "pdf" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const { sendTutorPrompt, openDock } = useLessonStudio();

  const runExport = useCallback(
    async (kind: "png" | "pdf", lesson: WhiteboardLesson) => {
      if (exporting) return;
      setExporting(kind);
      setExportError(null);
      try {
        if (kind === "png") await exportWhiteboardPng(lesson);
        else await exportWhiteboardPdf(lesson);
      } catch {
        setExportError("التصدير ماقدرش يكمل — جرّب تاني.");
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
    async (force: boolean) => {
      if (generating) return;
      setGenerating(true);
      try {
        const res = await fetch("/api/lesson/whiteboard", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, force }),
        });
        const data = (await res.json().catch(() => null)) as
          | { whiteboard?: unknown; error?: { message?: string } }
          | null;
        const lesson = readWhiteboardLesson(data?.whiteboard);
        if (res.ok && lesson) {
          setState({ kind: "ready", lesson: layoutWhiteboardLesson(lesson) });
          setExpanded(true);
        } else {
          setState({
            kind: "error",
            message: data?.error?.message ?? "الشرح المرئي ماتولّدش — جرّب تاني.",
          });
        }
      } catch {
        setState({ kind: "error", message: "حصل خطأ في الاتصال — جرّب تاني." });
      } finally {
        setGenerating(false);
      }
    },
    [dayId, generating]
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
                onClick={() => void generate(true)}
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
      {exportError && (
        <p className="mt-2 rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--danger-ink)]">
          {exportError}
        </p>
      )}

      {expanded && lesson && (
        <div className="mt-3">
          <Whiteboard lesson={lesson} dayId={dayId} onElementClick={askAboutElement} />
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

      {state.kind !== "ready" && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => void generate(false)}
            disabled={generating || state.kind === "loading"}
            className="btn btn-marker text-[12px] px-4 py-2 disabled:opacity-50"
          >
            {generating ? "🎨 بنرسم الشرح…" : state.kind === "loading" ? "…" : "🎨 ولّد الشرح المرئي"}
          </button>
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
  }
}
