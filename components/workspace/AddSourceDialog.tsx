"use client";

import { useState } from "react";
import { Globe, Loader2, PlaySquare, Type, Upload, X } from "lucide-react";
import type { Material } from "@/lib/pages-data";

type SourceTab = "file" | "text" | "url" | "youtube";

export function AddSourceDialog({
  subjectId,
  onClose,
  onUploadFile,
  onImported,
}: {
  subjectId: string | null;
  onClose: () => void;
  onUploadFile: () => void;
  onImported: (material: Material) => void;
}) {
  const [tab, setTab] = useState<SourceTab>("url");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || tab === "file") return;
    setError(null);
    setBusy(true);
    try {
      const payload =
        tab === "text"
          ? { mode: "text", title: title.trim(), text: text.trim(), subjectId }
          : { mode: tab, title: title.trim(), url: url.trim(), subjectId };
      const res = await fetch("/api/workspace/import-source", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.material) {
        setError(data?.error?.message ?? "تعذّر إضافة المصدر. جرّب تاني.");
        return;
      }
      onImported(data.material as Material);
      onClose();
    } catch {
      setError("حصل خطأ في الاتصال. جرّب تاني.");
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: SourceTab; label: string; Icon: typeof Globe }[] = [
    { id: "file", label: "ملف", Icon: Upload },
    { id: "url", label: "رابط ويب", Icon: Globe },
    { id: "youtube", label: "يوتيوب", Icon: PlaySquare },
    { id: "text", label: "نص مباشر", Icon: Type },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="إضافة مصدر للدفتر"
      onClick={onClose}
    >
      <div
        className="sheet-card w-full max-w-lg overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-rule px-4 py-3">
          <p className="m-0 font-display text-sm font-black text-ink">أضف مصدرًا للدفتر</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="rounded-lg p-1 text-ink-soft hover:bg-paper-3 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 border-b border-rule bg-paper-3/50 p-2">
          {tabs.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setError(null);
                }}
                className={`flex flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-bold transition ${
                  active
                    ? "border-rule-strong bg-paper text-ink shadow-sm"
                    : "border-transparent text-ink-soft hover:bg-paper/60 hover:text-ink"
                }`}
              >
                <Icon size={15} aria-hidden />
                {label}
              </button>
            );
          })}
        </div>

        <div className="p-4">
          {tab === "file" ? (
            <div className="space-y-3 text-center py-4">
              <p className="m-0 text-xs text-ink-soft">
                ارفع ملف PDF أو Word أو نص أو صورة أو فيديو أو صوت مباشرة من جهازك.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onUploadFile();
                }}
                className="btn btn-marker inline-flex items-center gap-2 text-sm"
              >
                <Upload size={15} aria-hidden />
                اختيار ملف من الجهاز
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void submit(e)} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-ink">
                  عنوان المصدر {tab === "text" ? "(اختياري)" : "(اختياري — بنجيبه تلقائيًا)"}
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: ملخص الفصل الثالث"
                  className="field w-full text-sm"
                />
              </div>

              {tab === "url" ? (
                <div>
                  <label className="mb-1 block text-xs font-bold text-ink">رابط الصفحة أو المقال</label>
                  <input
                    type="url"
                    required
                    dir="ltr"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com/article"
                    className="field w-full text-sm"
                  />
                </div>
              ) : null}

              {tab === "youtube" ? (
                <div>
                  <label className="mb-1 block text-xs font-bold text-ink">رابط فيديو يوتيوب</label>
                  <input
                    type="url"
                    required
                    dir="ltr"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="field w-full text-sm"
                  />
                  <p className="m-0 mt-1 text-[10px] text-ink-soft">
                    بنسحب النص/الترجمة (Captions) التلقائية للفيديو ونحفظها كمصدر جوه الدفتر.
                  </p>
                </div>
              ) : null}

              {tab === "text" ? (
                <div>
                  <label className="mb-1 block text-xs font-bold text-ink">النص</label>
                  <textarea
                    required
                    rows={6}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="الصق هنا المحاضرة أو المقال أو ملاحظاتك…"
                    className="field w-full text-sm"
                  />
                </div>
              ) : null}

              {error ? (
                <p role="alert" className="m-0 rounded-lg border border-redpen/30 bg-redpen/5 px-3 py-2 text-xs text-redpen">
                  {error}
                </p>
              ) : null}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={onClose} className="btn btn-quiet text-xs">
                  إلغاء
                </button>
                <button type="submit" disabled={busy} className="btn btn-marker inline-flex items-center gap-1.5 text-xs">
                  {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}
                  {busy ? "بيضيف المصدر…" : "إضافة للدفتر"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
