"use client";

import React, { useState } from "react";

/* ==========================================================================
   📎 CitationsBlock — توثيق إجابة المساعد بمصادره (المرحلة 2 — نمط NotebookLM)
   ==========================================================================
   كل اقتباس = جملة من إجابة المساعد + المقطع الداعم من مصدر الطالب.
   - الجمل بدون دليل حرفي في المصدر ما بتظهرش أصلًا (السيرفر بيستخرجها).
   - «افتح المصدر» بيودي الطالب لمساحة الدرس بتاعة المصدر نفسه.
   ========================================================================== */

export type ChatCitationView = {
  family: "lecture" | "material";
  sourceId: string;
  title: string;
  sentence: string;
  excerpt: string;
};

export function CitationsBlock({
  citations,
  onOpenSource,
}: {
  citations: ChatCitationView[];
  onOpenSource: (c: ChatCitationView) => void;
}) {
  const [open, setOpen] = useState(false);
  const sources = new Map<string, string>();
  for (const c of citations) sources.set(c.sourceId, c.title);

  return (
    <div className="mt-2 pt-2 border-t border-[var(--rule)]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-1 rounded-full bg-[var(--tag-bg)] text-ink hover:opacity-80 transition"
        aria-expanded={open}
      >
        📎 موثّق من {sources.size > 1 ? `${sources.size} مصادر` : "مصادرك"} ({citations.length})
        <span aria-hidden className="text-[9px]">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <ul className="mt-2 space-y-2">
          {citations.map((c, i) => (
            <li key={i} className="rounded-xl border border-[var(--rule)] bg-[var(--paper-2,transparent)] p-2.5 space-y-1.5">
              <p className="text-[11px] leading-relaxed text-ink">
                <span className="font-bold">«{c.sentence}»</span>
              </p>
              <p className="text-[11px] leading-relaxed text-ink-soft border-r-2 border-[var(--rule)] pr-2">
                {c.excerpt}
              </p>
              <button
                type="button"
                onClick={() => onOpenSource(c)}
                className="text-[10px] font-bold text-ink-soft hover:text-ink underline underline-offset-2 transition"
              >
                {c.family === "lecture" ? "🎧" : "📄"} افتح المصدر: {c.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
