"use client";

import React, { useState } from "react";
import { useNotebook } from "../LessonStudioProvider";
import { MAX_CONCEPT_CHARS } from "@/lib/lesson/compare";

/* ==========================================================================
   CompareCard — ⚖️ «قارن بين X وY» (Compare Mode):
   اختيار مفهومين ⇒ action: "compare" جوّه /api/lesson-content (كاش «ولّد مرة»)
   ⇒ مقارنة منظمة (تشابه / اختلاف بجدول / متى تستخدم) ⇒ تُضاف للنوتة عبر
   نفس مسار queueNotebookDraft (postMessage الموجود) — بدون endpoint جديد.
   ========================================================================== */

/** عرض جدول ماركداون بسيط (بدون مكتبات) — الصفوف |...| بتترندر جدولًا. */
function renderComparison(text: string): React.ReactNode {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  let tableRows: string[][] = [];

  const flushTable = (key: string) => {
    if (tableRows.length === 0) return;
    const [header, ...rows] = tableRows;
    out.push(
      <div key={key} className="overflow-x-auto my-2">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr>
              {header.map((cell, i) => (
                <th key={i} className="border border-rule bg-paper-3 px-2 py-1.5 text-right font-bold text-ink">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="border border-rule px-2 py-1.5 text-ink align-top">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableRows = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (line.startsWith("|")) {
      const cells = line.split("|").slice(1, -1).map((c) => c.trim());
      // سطر الفواصل (---) بيتخطى.
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) return;
      tableRows.push(cells);
      return;
    }
    flushTable(`tbl-${idx}`);
    if (!line) return;
    if (line.startsWith("**") && line.endsWith("**")) {
      out.push(
        <p key={idx} className="font-bold text-ink mt-2">
          {line.slice(2, -2)}
        </p>
      );
      return;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      out.push(
        <p key={idx} className="text-[11.5px] text-ink leading-relaxed ps-3 relative before:content-['•'] before:absolute before:right-0 before:text-ink-soft">
          {line.replace(/^[-*]\s*/, "")}
        </p>
      );
      return;
    }
    out.push(
      <p key={idx} className="text-[11.5px] text-ink leading-relaxed">
        {line}
      </p>
    );
  });
  flushTable("tbl-end");
  return <div className="space-y-1">{out}</div>;
}

export default function CompareCard({ dayId, topic, subject }: { dayId: string; topic: string; subject: string }) {
  const { queueNotebookDraft } = useNotebook();
  const [conceptA, setConceptA] = useState("");
  const [conceptB, setConceptB] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ a: string; b: string; body: string } | null>(null);

  const handleCompare = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "compare", conceptA, conceptB }),
      });
      const data = await response.json().catch(() => null);
      const body = typeof data?.body === "string" && data.body.trim() ? data.body : null;
      if (!response.ok || !body) {
        throw new Error(data?.error?.message || "المقارنة فشلت — جرّب تاني.");
      }
      setResult({ a: conceptA.trim(), b: conceptB.trim(), body });
    } catch (err) {
      setError(err instanceof Error ? err.message : "المقارنة فشلت — جرّب تاني.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[var(--r-sm)] border border-rule bg-paper p-3.5 space-y-2.5">
      <p className="eyebrow eyebrow-flush mb-0">⚖️ قارن بين مفهومين</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={conceptA}
          onChange={(e) => setConceptA(e.target.value)}
          maxLength={MAX_CONCEPT_CHARS}
          placeholder="المفهوم الأول…"
          className="field flex-1 min-w-[8rem] py-2 text-xs"
        />
        <span aria-hidden className="text-ink-soft text-xs shrink-0">مقابل</span>
        <input
          value={conceptB}
          onChange={(e) => setConceptB(e.target.value)}
          maxLength={MAX_CONCEPT_CHARS}
          placeholder="المفهوم التاني…"
          className="field flex-1 min-w-[8rem] py-2 text-xs"
        />
        <button
          onClick={() => void handleCompare()}
          disabled={busy || !conceptA.trim() || !conceptB.trim()}
          className="btn btn-quiet text-xs px-3.5 py-2 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy ? "بيقارن…" : "قارن"}
        </button>
      </div>
      {error && <p className="text-[11.5px] text-ink-soft">{error}</p>}
      {result && (
        <div className="rounded-xl border border-rule bg-paper-2 p-3 space-y-2">
          <span className="tag tag-quiet inline-block">مقارنة مخزّنة — «ولّد مرة» لنفس الزوج</span>
          <div dir="rtl">{renderComparison(result.body)}</div>
          <button
            onClick={() =>
              queueNotebookDraft({
                title: topic,
                body: `⚖️ مقارنة: ${result.a} × ${result.b}\n\n${result.body}`,
                source: "مقارنة",
              })
            }
            className="btn btn-quiet text-[11px] px-2.5 py-1.5"
          >
            📝 حوّلها لنوتة
          </button>
        </div>
      )}
      {!result && !error && (
        <p className="text-[10.5px] text-ink-soft leading-relaxed">
          المقارنة بتتبني على محتوى درس «{subject}» — وبعد التوليد تتحفظ للزيارات الجاية.
        </p>
      )}
    </div>
  );
}
