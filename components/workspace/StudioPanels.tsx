"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  FlaskConical,
  Loader2,
  MessageCircle,
  Mic,
  NotebookPen,
  Presentation,
  Upload,
  Wand2,
} from "lucide-react";
import { HUB_CORE_GROUPS, HUB_LOUNGE_GROUPS, hubTabHref } from "@/app/dashboard/components/hub-links";

/* ==========================================================================
   🧠 أعمدة «مركز المصادر» — نمط NotebookLM لمساحة العمل

   • WorkspaceSourcesPanel: قايمة المصادر الموحدة (ملفات، تسجيلات،
     محادثات، نوتات) — بيمين الصفحة. الضغطة على ملف بيفتحه في العارض
     الأوسط، والباقي لينكات مباشرة.
   • WorkspaceToolsPanel: أدوات الاستوديو — شمال الصفحة. في المرحلة 1
     لينكات سريعة + إجراء على المصدر المفتوح، والتوصيل العميق للمصادر
     المحددة جاي في مرحلة لاحقة.
   ========================================================================== */

export interface WorkspaceSource {
  id: string;
  kind: "file" | "lecture" | "chat" | "note";
  title: string;
  subtitle?: string;
  /** الأنواع اللي بتتفتح كصفحة كاملة (تسجيل/محادثة/نوتة) */
  href?: string;
}

const KIND_META: Record<
  WorkspaceSource["kind"],
  { label: string; Icon: typeof FileText }
> = {
  file: { label: "ملفات", Icon: FileText },
  lecture: { label: "تسجيلات", Icon: Mic },
  chat: { label: "محادثات", Icon: MessageCircle },
  note: { label: "نوتات", Icon: NotebookPen },
};

const KIND_ORDER: WorkspaceSource["kind"][] = ["file", "lecture", "note", "chat"];

function SourceRow({
  source,
  active,
  selected,
  onToggleSelect,
  onOpenFile,
}: {
  source: WorkspaceSource;
  active: boolean;
  selected: boolean;
  onToggleSelect?: (id: string) => void;
  onOpenFile: (s: WorkspaceSource) => void;
}) {
  const { Icon } = KIND_META[source.kind];
  const selectable = source.kind === "file" && Boolean(onToggleSelect);

  const body = (
    <>
      <span
        aria-hidden
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${
          active ? "border-transparent bg-ink text-paper-2" : "border-rule bg-paper-3 text-ink-soft"
        }`}
      >
        <Icon size={14} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold text-ink">{source.title}</span>
        {source.subtitle ? (
          <span className="block truncate text-[10px] text-ink-soft">{source.subtitle}</span>
        ) : null}
      </span>
    </>
  );

  /* ملفات المادة قابلة للتحديد (checkbox) — الضغطة على الاسم بتفتح العارض */
  if (selectable) {
    return (
      <div
        className={`flex items-center gap-1.5 rounded-lg border px-1.5 py-1.5 transition ${
          active
            ? "border-rule-strong bg-paper-3 shadow-sm"
            : selected
              ? "border-rule bg-paper-3"
              : "border-transparent hover:border-rule hover:bg-paper-3"
        }`}
      >
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggleSelect?.(source.id)}
          aria-label={`تحديد ${source.title}`}
          className="shrink-0 accent-[var(--accent)]"
        />
        <button
          type="button"
          onClick={() => onOpenFile(source)}
          className="flex min-w-0 flex-1 items-center gap-2 text-right"
          title={source.title}
        >
          {body}
        </button>
      </div>
    );
  }

  const cls = `flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-right transition ${
    active
      ? "border-rule-strong bg-paper-3 shadow-sm"
      : "border-transparent hover:border-rule hover:bg-paper-3"
  }`;

  return source.href ? (
    <Link key={source.id} href={source.href} className={cls} title={source.title}>
      {body}
    </Link>
  ) : (
    <button key={source.id} type="button" onClick={() => onOpenFile(source)} className={cls} title={source.title}>
      {body}
    </button>
  );
}

export function WorkspaceSourcesPanel({
  sources,
  activeId,
  selectedIds,
  onToggleSelect,
  onOpenFile,
  onUploadClick,
  onAddOtherSource,
  isUploading,
  uploadStep,
  canUpload,
}: {
  sources: WorkspaceSource[];
  /** id الملف المفتوح بصيغة «file:<id>» */
  activeId: string | null;
  /** الملفات المحددة بصيغة «file:<id>» — اختيار متعدد لأدوات الاستوديو */
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onOpenFile: (s: WorkspaceSource) => void;
  onUploadClick: () => void;
  /** فتح نافذة إضافة رابط ويب / يوتيوب / نص مباشر */
  onAddOtherSource?: () => void;
  isUploading: boolean;
  uploadStep: string;
  canUpload: boolean;
}) {
  return (
    <div className="sheet-card w-full min-w-0 overflow-hidden">
      <button
        type="button"
        onClick={onUploadClick}
        disabled={isUploading || !canUpload}
        className="flex w-full items-center justify-center gap-2 border-b border-rule bg-paper-3 px-3 py-2.5 text-sm font-bold text-ink transition hover:bg-paper disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isUploading ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Upload size={15} aria-hidden />}
        {isUploading ? uploadStep || "بيرفع…" : "ارفع مصدر"}
      </button>
      {onAddOtherSource ? (
        <button
          type="button"
          onClick={onAddOtherSource}
          disabled={!canUpload}
          className="flex w-full items-center justify-center gap-1.5 border-b border-rule bg-paper px-3 py-1.5 text-[11px] font-bold text-ink-soft transition hover:bg-paper-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          + رابط ويب · يوتيوب · نص مباشر
        </button>
      ) : null}

      <div className="max-h-72 space-y-3 overflow-y-auto p-2 xl:max-h-[calc(100vh-8rem)]">
        {sources.length === 0 ? (
          <p className="px-2 py-4 text-center text-xs text-ink-soft">
            مفيش مصادر لسه — ارفع ملف أو ابدأ محادثة وهتلاقي كل حاجة هنا.
          </p>
        ) : (
          KIND_ORDER.map((kind) => {
            const items = sources.filter((s) => s.kind === kind);
            if (items.length === 0) return null;
            const { label } = KIND_META[kind];
            return (
              <div key={kind}>
                <p className="mb-1 px-2 text-[10px] font-black text-ink-soft">
                  {label} · <span className="ltr-num">{items.length.toLocaleString("ar-EG")}</span>
                </p>
                <div className="space-y-1">
                  {items.map((s) => (
                    <SourceRow
                      key={s.id}
                      source={s}
                      active={s.id === activeId}
                      selected={selectedIds?.has(s.id) ?? false}
                      onToggleSelect={onToggleSelect}
                      onOpenFile={onOpenFile}
                    />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

const TOOLS: { href: string; label: string; Icon: typeof Wand2 }[] = [
  { href: "/dashboard/hub?g=ai&t=create", label: "استوديو ماجيكلي", Icon: Wand2 },
  { href: "/dashboard/hub?g=planning&t=notebook", label: "النوتة", Icon: NotebookPen },
  { href: "/dashboard/hub?g=learning&t=slides", label: "العروض", Icon: Presentation },
  { href: "/exams", label: "بنك الامتحانات", Icon: FlaskConical },
];

/* 🗂️ قايمة كل الصفحات — من مصدر الحقيقة الوحيد (hub-links) —
   بتتنشر مطوية في لوحة الأدوات عشان مفيش صفحة تبقى مخفية. */
const ALL_PAGE_GROUPS: { label: string; items: { label: string; href: string }[] }[] = [
  ...HUB_CORE_GROUPS.map((g) => ({
    label: g.label,
    items: g.items.map((i) => ({ label: i.label, href: i.href ?? hubTabHref("/dashboard/hub", g.id, i.id) })),
  })),
  ...HUB_LOUNGE_GROUPS.map((g) => ({
    label: g.label,
    items: g.items.map((i) => ({ label: i.label, href: i.href ?? hubTabHref("/dashboard/lounge", g.id, i.id) })),
  })),
];

export function WorkspaceToolsPanel({
  hasOpenFile,
  onAskAssistant,
  selectedCount = 0,
  onSummarizeSelection,
  onAskSelection,
  isSummarizingSelection = false,
  selectionResult = "",
  onSaveAsNote,
  isSavingNote = false,
}: {
  hasOpenFile: boolean;
  onAskAssistant: () => void;
  /** عدد المصادر المحددة (ملفات) — بصفر القسم بيختفي */
  selectedCount?: number;
  onSummarizeSelection?: () => void;
  onAskSelection?: () => void;
  isSummarizingSelection?: boolean;
  /** ناتج آخر عملية على المحدد — بيتعرض جوه اللوحة */
  selectionResult?: string;
  /** 📓 حفظ الناتج كملاحظة في مفكرة الطالب (نمط NotebookLM) */
  onSaveAsNote?: () => void;
  isSavingNote?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const copyResult = async () => {
    try {
      await navigator.clipboard.writeText(selectionResult);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* الحافظة مقفولة — التنزيل بيفضل شغال */
    }
  };

  const downloadResult = () => {
    const blob = new Blob([selectionResult], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "magicly-ملخص-المصادر.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="sheet-card p-2">
      <p className="mb-2 px-2 text-[10px] font-black text-ink-soft">🛠️ أدوات الاستوديو</p>

      {/* ✦ أدوات على المصادر المحددة — نمط NotebookLM */}
      {selectedCount > 0 ? (
        <div className="mb-2 space-y-1.5 rounded-lg border border-rule-strong bg-paper-3 p-2">
          <p className="text-[10px] font-black text-ink">
            المحدّد · <span className="ltr-num">{selectedCount.toLocaleString("ar-EG")}</span> مصدر
          </p>
          {onSummarizeSelection ? (
            <button
              type="button"
              onClick={onSummarizeSelection}
              disabled={isSummarizingSelection}
              className="flex w-full items-center gap-2 rounded-lg border border-rule bg-paper px-2 py-1.5 text-right text-xs font-bold text-ink transition hover:bg-paper-3 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSummarizingSelection ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <FileText size={14} aria-hidden className="text-ink-soft" />
              )}
              {isSummarizingSelection ? "بيلخّص…" : "لخّص المحدّد"}
            </button>
          ) : null}
          {onAskSelection ? (
            <button
              type="button"
              onClick={onAskSelection}
              className="flex w-full items-center gap-2 rounded-lg border border-rule bg-paper px-2 py-1.5 text-right text-xs font-bold text-ink transition hover:bg-paper-3"
            >
              <MessageCircle size={14} aria-hidden className="text-ink-soft" />
              اسأل عن المحدّد
            </button>
          ) : null}
          {selectionResult ? (
            <div className="space-y-1.5 border-t border-rule pt-1.5">
              <div className="max-h-52 overflow-y-auto text-[11px] leading-relaxed whitespace-pre-wrap text-ink">
                {selectionResult}
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void copyResult()}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-rule bg-paper px-2 py-1 text-[11px] font-bold text-ink transition hover:bg-paper-3"
                >
                  {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                  {copied ? "اتنسخ" : "نسخ"}
                </button>
                <button
                  type="button"
                  onClick={downloadResult}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-rule bg-paper px-2 py-1 text-[11px] font-bold text-ink transition hover:bg-paper-3"
                >
                  <Download size={12} aria-hidden />
                  تنزيل .md
                </button>
              </div>
              {onSaveAsNote ? (
                <button
                  type="button"
                  onClick={onSaveAsNote}
                  disabled={isSavingNote}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rule-strong bg-paper px-2 py-1 text-[11px] font-bold text-ink transition hover:bg-paper-3 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSavingNote ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <NotebookPen size={12} aria-hidden />}
                  {isSavingNote ? "بيحفظ…" : "احفظه كملاحظة 📓"}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasOpenFile ? (
        <button
          type="button"
          onClick={onAskAssistant}
          className="mb-1 flex w-full items-center gap-2 rounded-lg border border-rule bg-paper-3 px-2 py-1.5 text-right text-xs font-bold text-ink transition hover:bg-paper"
        >
          <MessageCircle size={14} aria-hidden className="text-ink-soft" />
          اسأل عن المصدر المفتوح
        </button>
      ) : null}

      <div className="space-y-1">
        {TOOLS.map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            className="flex items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-xs font-bold text-ink transition hover:border-rule hover:bg-paper-3"
          >
            <Icon size={14} aria-hidden className="text-ink-soft" />
            {label}
          </Link>
        ))}
      </div>

      {/* 🗂️ كل صفحات المنصة — مطوية عشان الزحمة */}
      <details className="mt-2 border-t border-rule pt-2">
        <summary className="flex cursor-pointer items-center gap-1.5 px-2 text-[11px] font-black text-ink-soft transition hover:text-ink">
          <ChevronDown size={12} aria-hidden />
          كل الصفحات
        </summary>
        <div className="mt-2 space-y-2 max-h-64 overflow-y-auto">
          {ALL_PAGE_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="mb-0.5 px-2 text-[10px] font-black text-ink-soft">{group.label}</p>
              {group.items.map((item) => (
                <Link
                  key={item.href + item.label}
                  href={item.href}
                  className="block truncate rounded-lg px-2 py-1 text-[11px] font-bold text-ink transition hover:bg-paper-3"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </details>

      {selectedCount === 0 ? (
        <p className="mt-2 px-2 text-[10px] leading-relaxed text-ink-soft">
          حدّد ملفين أو أكتر من قايمة المصادر عشان الأدوات تشتغل عليهم مع بعض.
        </p>
      ) : null}
    </div>
  );
}
