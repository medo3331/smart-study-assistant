"use client";

import React, { useState } from "react";
import { flushSync } from "react-dom";
import { formatTimestamp, type LessonCitedExplanation } from "@/lib/lesson/citations";

/**
 * 🖨️ Export PDF (P2) — تصدير الشرح/الملخص للطباعة (PDF من متصفح الطالب).
 * أرخص وأضمن طريق: view مخصص للطباعة (#lesson-print-root في globals.css)
 * + window.print() — بدون مكتبات جديدة وبدون خدمة خارجية.
 *
 * كل نداء بيطبع نطاق واحد فقط (الشرح أو الملخص) عبر data-print-scope،
 * والـ print root نفسه مختفي تمامًا خارج الطباعة.
 */

type PrintScope = "explanation" | "summary";

/** عارض markdown مبسّط للطباعة — عناوين/قوائم/عريض، من غير ids ولا تفاعل. */
function PrintMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let listBuffer: string[] = [];

  const flushList = (key: string) => {
    if (listBuffer.length === 0) return;
    elements.push(
      <ul key={key} style={{ listStyle: "disc", paddingInlineStart: "1.25rem", margin: "0.25rem 0" }}>
        {listBuffer.map((item, i) => (
          <li key={i} style={{ marginBottom: "0.2rem" }}>{renderInline(item)}</li>
        ))}
      </ul>
    );
    listBuffer = [];
  };

  const renderInline = (line: string): React.ReactNode => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <React.Fragment key={i}>{part}</React.Fragment>
    );
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`list-${idx}`);
      return;
    }
    if (line.startsWith("## ")) {
      flushList(`list-${idx}`);
      elements.push(
        <h3 key={idx} style={{ fontSize: "1rem", fontWeight: 700, margin: "0.9rem 0 0.3rem" }}>
          {renderInline(line.replace(/^##\s*/, ""))}
        </h3>
      );
      return;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      listBuffer.push(line.replace(/^[-*]\s*/, ""));
      return;
    }
    flushList(`list-${idx}`);
    elements.push(<p key={idx} style={{ margin: "0.3rem 0", lineHeight: 1.8 }}>{renderInline(line)}</p>);
  });
  flushList("list-end");

  return <div>{elements}</div>;
}

/** الشرح الم citied للطباعة: الأقسام + كل claim بمرجعه واقتباسه المتحقَّق منه. */
function PrintCited({ cited }: { cited: LessonCitedExplanation }) {
  return (
    <div>
      {cited.sections.map((section, si) => (
        <section key={si} style={{ marginBottom: "1rem" }}>
          <h3 style={{ fontSize: "1rem", fontWeight: 700, margin: "0.9rem 0 0.3rem" }}>{section.heading}</h3>
          <ul style={{ listStyle: "disc", paddingInlineStart: "1.25rem" }}>
            {section.claims.map((claim, ci) => (
              <li key={ci} style={{ marginBottom: "0.35rem", lineHeight: 1.8 }}>
                {claim.text}
                {(claim.unitLabel || claim.start != null) && (
                  <span style={{ fontSize: "0.72rem", color: "#555" }}>
                    {" "}— [{claim.unitLabel ?? (claim.start != null ? formatTimestamp(claim.start) : "")}]
                  </span>
                )}
                {claim.quote && (
                  <span style={{ display: "block", fontSize: "0.78rem", color: "#555", borderInlineStart: "2px solid #bbb", paddingInlineStart: "0.5rem", margin: "0.15rem 0 0.2rem" }}>
                    «{claim.quote}»
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export default function LessonPrintExport({
  title,
  subject,
  sourceLabel,
  explanation,
  explanationCited,
  summary,
  summaryLabel,
}: {
  title: string;
  subject: string;
  sourceLabel: string;
  explanation: string | null;
  explanationCited: LessonCitedExplanation | null;
  summary: string | null;
  summaryLabel: string | null;
}) {
  const [scope, setScope] = useState<PrintScope>("explanation");

  const canExplanation = Boolean(explanation?.trim() || explanationCited);
  const canSummary = Boolean(summary?.trim());
  if (!canExplanation && !canSummary) return null;

  const print = (next: PrintScope) => {
    if (typeof window === "undefined") return;
    // flushSync عشان الـ DOM يتحدّث قبل window.print() — الطباعة بترندر الصفحة فورًا.
    flushSync(() => setScope(next));
    window.print();
  };

  const printedAt = new Date().toLocaleDateString("ar-EG");

  return (
    <>
      <div className="flex items-center gap-1.5">
        {canExplanation && (
          <button
            onClick={() => print("explanation")}
            className="btn btn-quiet text-xs px-2.5 py-1.5"
            title="تصدير الشرح الحالي للطباعة / PDF"
          >
            🖨️ تصدير الشرح
          </button>
        )}
        {canSummary && (
          <button
            onClick={() => print("summary")}
            className="btn btn-quiet text-xs px-2.5 py-1.5"
            title="تصدير الملخص النشط للطباعة / PDF"
          >
            🖨️ تصدير الملخص
          </button>
        )}
      </div>

      {/* عرض الطباعة — مخفي تمامًا خارج @media print (قواعده في globals.css) */}
      <div
        id="lesson-print-root"
        data-print-scope={scope}
        dir="rtl"
        lang="ar"
      >
        <header style={{ borderBottom: "2px solid #222", paddingBottom: "0.5rem", marginBottom: "1rem" }}>
          <h1 style={{ fontSize: "1.3rem", fontWeight: 700, margin: 0 }}>{title}</h1>
          {subject && <p style={{ fontSize: "0.85rem", color: "#444", margin: "0.2rem 0 0" }}>{subject}</p>}
          <p style={{ fontSize: "0.72rem", color: "#666", margin: "0.35rem 0 0" }}>
            المصدر: {sourceLabel} · صُدِّر في {printedAt} · Magicly Learning Studio
          </p>
        </header>

        {canExplanation && (
          <div data-print-section="explanation">
            {explanationCited ? <PrintCited cited={explanationCited} /> : <PrintMarkdown text={explanation ?? ""} />}
          </div>
        )}

        {canSummary && (
          <div data-print-section="summary">
            {summaryLabel && (
              <p style={{ fontSize: "0.8rem", fontWeight: 700, color: "#444", margin: "0 0 0.4rem" }}>
                الملخص ({summaryLabel})
              </p>
            )}
            <PrintMarkdown text={summary ?? ""} />
          </div>
        )}
      </div>
    </>
  );
}
