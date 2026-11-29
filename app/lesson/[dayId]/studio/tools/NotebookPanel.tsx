"use client";

import React, { useRef } from "react";
import { useLessonStudio, useNotebook, MAX_NOTE_DRAFT_CHARS } from "../LessonStudioProvider";
import FloatingWindow from "../FloatingWindow";

/* ==========================================================================
   NotebookPanel (§4.3) — النوتة المرتبطة بالدرس: **نافذة عائمة** عبر
   FloatingWindow المشتركة (مطلب «إعادة هيكلة مساحة العمل»).
   - Desktop (lg+): سحب من الهيدر + resize من الحواف + تصغير pill + إغلاق
     مع زر استعادة عائم — الموضع والحجم محفوظين لكل درس في localStorage.
   - Mobile (< lg): bottom sheet زي ما هي.
   مسار الإضافة (قرار مقفول §7.1-2 — postMessage مباشر — زي ما هو بالظبط):
     queueNotebookDraft ⇒ Preview ⇒ موافقة الطالب ⇒ postMessage للـ iframe
     بحدث `magicly:append-note` (نفس الأوريجين فقط) ⇒ Undo يرجّع آخر إضافة.
   ========================================================================== */

export default function NotebookPanel() {
  const { lesson } = useLessonStudio();
  const { notebook, openNotebook, closeNotebook, approvePendingDraft, dismissPendingDraft, undoLastAppend } = useNotebook();
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  /** إرسال حدث للنوتة — نفس الأوريجين فقط، بلا هدف ⇒ تجاهل صامت. */
  const postToNotebook = (type: string) => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type }, window.location.origin);
    } catch {
      /* تجاهل */
    }
  };

  const handleApprove = () => {
    const approved = approvePendingDraft();
    if (!approved) return;
    // payload محدود الحجم — نفس حدود الـ listener على الطرف التاني.
    const payload = {
      title: approved.title.slice(0, 300),
      body: approved.body.slice(0, MAX_NOTE_DRAFT_CHARS),
      source: approved.source.slice(0, 200),
    };
    try {
      frameRef.current?.contentWindow?.postMessage(
        { type: "magicly:append-note", payload },
        window.location.origin // same-origin فقط — القرار المقفول
      );
    } catch {
      /* تجاهل — الحقن best-effort */
    }
  };

  const handleUndo = () => {
    postToNotebook("magicly:undo-append");
    undoLastAppend();
  };

  return (
    <FloatingWindow
      id="notebook"
      dayId={lesson.dayId}
      title="النوتة المرتبطة بالدرس"
      icon="📝"
      open={notebook.open}
      onOpen={() => openNotebook()}
      onClose={closeNotebook}
      width={560}
      height={520}
      minWidth={340}
      minHeight={280}
      mobile="sheet"
      restoreLabel="النوتة"
      ariaLabel="النوتة المرتبطة بالدرس"
      headerExtra={
        <button
          type="button"
          onClick={handleUndo}
          disabled={!notebook.lastAppended}
          className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          title="رجّع آخر إضافة اتضافت للنوتة"
        >
          ↩️ تراجع
        </button>
      }
    >
      <div className="h-full flex flex-col overflow-y-auto">
        {/* ─── Preview: النص اللي هيضاف + المصدر — قبل الكتابة ─── */}
        {notebook.pendingDraft && (
          <div className="mx-4 mt-3 rounded-xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="tag">معاينة قبل الإضافة</span>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={dismissPendingDraft} className="btn btn-quiet text-[11px] px-2.5 py-1.5">
                  تجاهل
                </button>
                <button type="button" onClick={handleApprove} className="btn btn-marker text-[11px] px-3 py-1.5">
                  أضف للنوتة
                </button>
              </div>
            </div>
            <p className="text-[12px] font-bold text-ink">{notebook.pendingDraft.title}</p>
            <p className="text-[11.5px] text-ink-soft leading-relaxed line-clamp-4 whitespace-pre-wrap">
              {notebook.pendingDraft.body}
            </p>
            <p className="text-[10px] text-ink-soft">المصدر: {notebook.pendingDraft.source}</p>
          </div>
        )}

        {/* ─── نفس الأوريجين — IndexedDB والكوتة بيتقاسموا مع الرئيسية ─── */}
        <iframe
          ref={frameRef}
          src="/notes?beside=1"
          title="النوتة — مرتبطة بالدرس"
          className="w-full flex-1 min-h-[45vh] border-0 block"
        />
      </div>
    </FloatingWindow>
  );
}
