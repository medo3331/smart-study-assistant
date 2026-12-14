"use client";

import Link from "next/link";
import {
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
  onOpenFile,
}: {
  source: WorkspaceSource;
  active: boolean;
  onOpenFile: (s: WorkspaceSource) => void;
}) {
  const { Icon } = KIND_META[source.kind];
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
        <span className={`block truncate text-xs font-bold ${active ? "text-ink" : "text-ink"}`}>
          {source.title}
        </span>
        {source.subtitle ? (
          <span className="block truncate text-[10px] text-ink-soft">{source.subtitle}</span>
        ) : null}
      </span>
    </>
  );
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
  onOpenFile,
  onUploadClick,
  isUploading,
  uploadStep,
  canUpload,
}: {
  sources: WorkspaceSource[];
  /** id الملف المفتوح بصيغة «file:<id>» */
  activeId: string | null;
  onOpenFile: (s: WorkspaceSource) => void;
  onUploadClick: () => void;
  isUploading: boolean;
  uploadStep: string;
  canUpload: boolean;
}) {
  return (
    <div className="sheet-card overflow-hidden">
      <button
        type="button"
        onClick={onUploadClick}
        disabled={isUploading || !canUpload}
        className="flex w-full items-center justify-center gap-2 border-b border-rule bg-paper-3 px-3 py-2.5 text-sm font-bold text-ink transition hover:bg-paper disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isUploading ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Upload size={15} aria-hidden />}
        {isUploading ? uploadStep || "بيرفع…" : "ارفع مصدر"}
      </button>

      <div className="max-h-72 space-y-3 overflow-y-auto p-2 lg:max-h-[calc(100vh-8rem)]">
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
                    <SourceRow key={s.id} source={s} active={s.id === activeId} onOpenFile={onOpenFile} />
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

export function WorkspaceToolsPanel({
  hasOpenFile,
  onAskAssistant,
}: {
  hasOpenFile: boolean;
  onAskAssistant: () => void;
}) {
  return (
    <div className="sheet-card p-2">
      <p className="mb-2 px-2 text-[10px] font-black text-ink-soft">🛠️ أدوات الاستوديو</p>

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

      <p className="mt-2 px-2 text-[10px] leading-relaxed text-ink-soft">
        المرحلة الجاية: الأدوات تشتغل على المصادر المحددة مباشرة.
      </p>
    </div>
  );
}
