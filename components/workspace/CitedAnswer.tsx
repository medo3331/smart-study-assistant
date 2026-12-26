"use client";

import { useState } from "react";
import { BookOpen, ExternalLink, X } from "lucide-react";
import { parseCitationSegments, type NotebookCitation } from "@/lib/workspace/notebook-core";

function parsePageNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  // استخراج الرقم الأول من النص (يمكن أن يكون "ص/شريحة 5" أو "5" أو "page 3")
  const match = raw.match(/(?:ص\/شريحة|page|شريحة)?\s*(\d+)/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

export function CitedAnswer({
  content,
  citations = [],
  usedCitationIndices,
  fallbackSources,
  model,
  retrievalMode,
  totalChunksScanned,
  onOpenSource,
}: {
  content: string;
  citations?: NotebookCitation[];
  usedCitationIndices?: number[];
  fallbackSources?: string[];
  model?: string;
  retrievalMode?: "semantic" | "hybrid" | "keyword" | "overview";
  totalChunksScanned?: number;
  onOpenSource?: (sourceId: string, page?: number | null) => void;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const byIndex = new Map<number, NotebookCitation>(citations.map((c) => [c.index, c]));
  const maxIndex = citations.length;
  const segments = parseCitationSegments(content, maxIndex);

  const visibleCitations =
    usedCitationIndices && usedCitationIndices.length > 0
      ? usedCitationIndices.map((idx) => byIndex.get(idx)).filter((c): c is NotebookCitation => Boolean(c))
      : citations.slice(0, 6);

  const activeCitation = activeIndex !== null ? byIndex.get(activeIndex) ?? null : null;

  return (
    <div className="space-y-2">
      <div className="whitespace-pre-wrap break-words leading-relaxed">
        {segments.map((seg, idx) => {
          if (seg.type === "text") {
            return <span key={`t-${idx}`}>{seg.value}</span>;
          }
          const citation = byIndex.get(seg.index);
          const isOpen = activeIndex === seg.index;
          return (
            <button
              key={`c-${idx}`}
              type="button"
              onClick={() => setActiveIndex(isOpen ? null : seg.index)}
              title={
                citation
                  ? `${citation.title}${citation.page ? ` · ص/شريحة ${citation.page}` : citation.chunkIndex ? ` · شريحة ${citation.chunkIndex}` : ""}${citation.page || citation.chunkIndex ? ` (${citation.title})` : ""}`
                  : `مصدر ${seg.index}`
              }
              aria-label={`عرض الاستشهاد ${seg.index}${citation ? `: ${citation.title}` : ""}`}
              aria-expanded={isOpen}
              className={`mx-0.5 inline-flex items-center justify-center rounded-md border px-1.5 py-0 text-[10px] font-black leading-4 align-baseline transition ltr-num ${
                isOpen
                  ? "border-transparent bg-ink text-paper-2"
                  : "border-rule-strong bg-paper text-ink hover:bg-paper-2"
              }`}
            >
              {seg.index}
            </button>
          );
        })}
      </div>

      {activeCitation ? (
        <div
          role="region"
          aria-label={`تفاصيل الاستشهاد ${activeCitation.index}`}
          className="rounded-xl border border-rule-strong bg-paper p-2.5 text-right shadow-sm space-y-1.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex items-center gap-1.5">
              <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-ink px-1 text-[10px] font-black text-paper-2 ltr-num">
                {activeCitation.index}
              </span>
              <BookOpen size={13} className="shrink-0 text-ink-soft" aria-hidden />
              <span className="truncate text-xs font-bold text-ink">{activeCitation.title}</span>
              {activeCitation.page ? (
                <span className="shrink-0 rounded-full border border-rule bg-paper-3 px-1.5 py-0 text-[10px] font-bold text-ink">
                  ص/شريحة {activeCitation.page}
                </span>
              ) : activeCitation.chunkIndex ? (
                <span className="shrink-0 rounded-full border border-rule bg-paper-3 px-1.5 py-0 text-[10px] text-ink-soft">
                  شريحة {activeCitation.chunkIndex}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setActiveIndex(null)}
              aria-label="إغلاق الاستشهاد"
              className="rounded p-0.5 text-ink-soft hover:bg-paper-3 hover:text-ink"
            >
              <X size={13} />
            </button>
          </div>
          <p className="m-0 text-[11px] leading-relaxed text-ink-soft line-clamp-4">
            “{activeCitation.snippet}”
          </p>
          {onOpenSource ? (
            <button
              type="button"
              onClick={() => onOpenSource(activeCitation.sourceId, parsePageNumber(activeCitation.page))}
              className="inline-flex items-center gap-1 rounded-lg border border-rule bg-paper-3 px-2 py-1 text-[11px] font-bold text-ink transition hover:bg-paper-2"
            >
              <ExternalLink size={11} aria-hidden />
              {parsePageNumber(activeCitation.page)
                ? `افتح ص/شريحة ${parsePageNumber(activeCitation.page)}`
                : "افتح المصدر"}
            </button>
          ) : null}
        </div>
      ) : null}

      {visibleCitations.length > 0 || fallbackSources?.length || model || retrievalMode ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-rule/60 pt-1.5 text-[10px] text-ink-soft">
          {visibleCitations.length > 0 ? (
            visibleCitations.map((c) => {
              const isOpen = activeIndex === c.index;
              return (
                <button
                  key={`${c.index}-${c.sourceId}`}
                  type="button"
                  onClick={() => setActiveIndex(isOpen ? null : c.index)}
                  className={`inline-flex max-w-[180px] items-center gap-1 truncate rounded-full border px-2 py-0.5 transition ${
                    isOpen
                      ? "border-transparent bg-ink text-paper-2"
                      : "border-rule bg-paper text-ink hover:bg-paper-2"
                  }`}
                >
                  <span className="font-black ltr-num">[{c.index}]</span>
                  <span className="truncate">{c.title}</span>
                </button>
              );
            })
          ) : fallbackSources?.length ? (
            <span>من: {fallbackSources.join("، ")}</span>
          ) : null}
          {retrievalMode ? (
            <span
              className="rounded-full border border-rule bg-paper px-1.5 py-0 text-[10px] font-bold text-ink-soft"
              title={
                totalChunksScanned
                  ? `تم فحص ${totalChunksScanned} مقطع من مصادرك`
                  : "استرجاع ذكي من مصادر الدفتر"
              }
            >
              {retrievalMode === "semantic"
                ? "🧠 بحث دلالي"
                : retrievalMode === "hybrid"
                  ? "⚡ بحث هجين"
                  : retrievalMode === "overview"
                    ? "📚 نظرة عامة"
                    : "🔎 RAG"}
              {totalChunksScanned && totalChunksScanned > 1 ? (
                <span className="ms-1 ltr-num">({citations.length}/{totalChunksScanned})</span>
              ) : null}
            </span>
          ) : null}
          {model ? <span className="ms-auto">⚡ {model}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
