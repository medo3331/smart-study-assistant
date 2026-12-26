"use client";

// components/lab/CodeEditor.tsx
//
// Phase 8 — محرر كود خفيف بلا اعتماديات جديدة (S6).
//
// ⚠️ قرار اعتمادي مؤجل وموثق: Monaco/CodeMirror يحتاجان إضافة اعتمادية في
// package.json (خارج مثلث ملكية هذه الجولة) + قرار حجم الـ bundle. الواجهة
// هنا (props) هي نفسها التي سيأخذها Monaco لاحقًا — التبديل = استبدال
// التنفيذ الداخلي لهذا الملف فقط دون لمس LabPanel.
//
// المزايا المطلوبة للتمارين: خط أحادي، LTR، بلا تدقيق إملائي، إدخال Tab
// بمسافات (حماية من فقدان التركيز)، أرقام أسطر.

import { useMemo, type ChangeEvent, type KeyboardEvent } from "react";

export function CodeEditor({
  value,
  onChange,
  language,
  minLines = 8,
  maxLines = 24,
  readOnly = false,
  ariaLabel = "محرر الكود",
  onRun,
}: {
  value: string;
  onChange: (next: string) => void;
  language?: string | null;
  minLines?: number;
  maxLines?: number;
  readOnly?: boolean;
  ariaLabel?: string;
  /** اختصار Ctrl/Cmd+Enter للتشغيل السريع. */
  onRun?: () => void;
}) {
  const lineCount = useMemo(() => Math.max(1, value.split("\n").length), [value]);
  const gutterLines = Math.min(Math.max(lineCount, minLines), maxLines);
  const gutter = useMemo(
    () => Array.from({ length: gutterLines }, (_, i) => i + 1).join("\n"),
    [gutterLines],
  );

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      onRun?.();
      return;
    }
    if (e.key !== "Tab") return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = value.slice(0, start) + "    " + value.slice(end);
    onChange(next);
    // إعادة المؤشر بعد المسافات الأربعة — في الـ frame التالي بعد التحكم.
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 4;
    });
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    onChange(e.target.value);
  }

  return (
    <div
      className="flex rounded-lg border border-rule overflow-hidden bg-[var(--code-bg, #0f172a)]"
      dir="ltr"
      data-language={language || "text"}
    >
      <pre
        aria-hidden="true"
        className="select-none px-2 py-2 text-right text-xs leading-6 font-mono text-slate-500 bg-black/20 m-0"
      >
        {gutter}
      </pre>
      <textarea
        aria-label={ariaLabel}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        rows={Math.min(Math.max(lineCount + 1, minLines), maxLines)}
        className="flex-1 resize-y px-3 py-2 text-xs leading-6 font-mono text-slate-100 bg-transparent outline-none m-0"
      />
    </div>
  );
}
