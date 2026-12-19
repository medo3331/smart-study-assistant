"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, Download, NotebookPen, Trash2 } from "lucide-react";
import type { StudioArtifact } from "@/lib/workspace/notebook-storage";
import { PodcastPlayer } from "./PodcastPlayer";
import { NotebookMindMapView } from "./NotebookMindMapView";

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ar-EG", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function StudioArtifactsList({
  artifacts,
  onSaveAsNote,
  onDelete,
  savingId,
}: {
  artifacts: StudioArtifact[];
  onSaveAsNote: (artifact: StudioArtifact) => void;
  onDelete: (id: string) => void;
  savingId?: string | null;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(artifacts[0]?.id ?? null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (artifacts.length === 0) return null;

  const copyArtifact = async (artifact: StudioArtifact) => {
    try {
      await navigator.clipboard.writeText(artifact.text);
      setCopiedId(artifact.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === artifact.id ? null : prev)), 2000);
    } catch {
      // الحافظة مقفولة
    }
  };

  const downloadArtifact = (artifact: StudioArtifact) => {
    const safeName = artifact.title.replace(/[^\p{L}\p{N}\s_-]+/gu, "").trim() || "artifact";
    const blob = new Blob([artifact.text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `magicly-${safeName}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <details className="border-t border-rule bg-paper-3/25" open={artifacts.length <= 2}>
      <summary className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs font-black text-ink">
        <span>
          🗂️ مخرجات الاستوديو المحفوظة · <span className="ltr-num">{artifacts.length.toLocaleString("ar-EG")}</span>
        </span>
        <span className="text-[10px] font-normal text-ink-soft">محفوظة لهذا الدفتر</span>
      </summary>
      <div className="space-y-2 px-3 pb-3 max-h-80 overflow-y-auto">
        {artifacts.map((artifact) => {
          const isOpen = expandedId === artifact.id;
          return (
            <div key={artifact.id} className="rounded-xl border border-rule bg-paper overflow-hidden">
              <button
                type="button"
                onClick={() => setExpandedId(isOpen ? null : artifact.id)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-right hover:bg-paper-3/60 transition"
                aria-expanded={isOpen}
              >
                <div className="min-w-0">
                  <p className="m-0 truncate text-xs font-bold text-ink">{artifact.title}</p>
                  <p className="m-0 truncate text-[10px] text-ink-soft">
                    {artifact.sourceTitles.length > 0 ? artifact.sourceTitles.slice(0, 2).join("، ") : "مصادر الدفتر"}
                    {artifact.createdAt ? ` · ${formatShortDate(artifact.createdAt)}` : ""}
                  </p>
                </div>
                {isOpen ? <ChevronUp size={14} className="shrink-0 text-ink-soft" /> : <ChevronDown size={14} className="shrink-0 text-ink-soft" />}
              </button>

              {isOpen ? (
                <div className="space-y-2 border-t border-rule p-3">
                  {artifact.audio && artifact.audio.length > 0 ? (
                    <PodcastPlayer
                      segments={artifact.audio}
                      title={artifact.title}
                      cost={artifact.cost}
                    />
                  ) : artifact.kind === "mindmap" ? (
                    <NotebookMindMapView title={artifact.title} markdown={artifact.text} />
                  ) : (
                    <div className="max-h-56 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-ink">
                      {artifact.text}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-rule pt-2">
                    <button
                      type="button"
                      onClick={() => onSaveAsNote(artifact)}
                      disabled={savingId === artifact.id}
                      className="btn btn-quiet text-[11px] inline-flex items-center gap-1"
                    >
                      <NotebookPen size={12} aria-hidden />
                      {savingId === artifact.id ? "بيحفظ…" : "احفظ كملاحظة"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyArtifact(artifact)}
                      className="btn btn-quiet text-[11px] inline-flex items-center gap-1"
                    >
                      {copiedId === artifact.id ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                      {copiedId === artifact.id ? "اتنسخ" : "نسخ"}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadArtifact(artifact)}
                      className="btn btn-quiet text-[11px] inline-flex items-center gap-1"
                    >
                      <Download size={12} aria-hidden />
                      .md
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(artifact.id)}
                      aria-label={`حذف ${artifact.title}`}
                      className="btn btn-quiet ms-auto text-[11px] text-redpen inline-flex items-center gap-1"
                    >
                      <Trash2 size={12} aria-hidden />
                      حذف
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </details>
  );
}
