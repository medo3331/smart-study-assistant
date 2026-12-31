"use client";

/**
 * SplitFileViewer — عارض ملف الطالب جوه وضع «Split Screen» جنب السبورة.
 *
 * - PDF ⇒ عدد الصفحات بيتحسب على الكلاينت بـ pdfjs من الرابط الموقّع (نفس نمط
 *   FileManager — من غير أي عمود جديد في جدول files)، والصفحات بتترسم من
 *   /api/files/[id]/pages/[page]/image مع تنقل بين الصفحات.
 * - أي نوع تاني ⇒ رابط موقّع لفتح الملف في تاب جديد (الموديل بيشرح من نصه على أي حال).
 */

import { useEffect, useState } from "react";

export type SplitFileInfo = {
  id: string;
  name: string;
  fileType?: string;
};

export function SplitFileViewer({ file, onClose }: { file: SplitFileInfo; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const isPdf = file.fileType === "pdf";

  // رابط موقّع (ساعة) — needed لحساب صفحات PDF وللفتح الخارجي لأي نوع.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fileId: file.id }),
        });
        const data = (await res.json().catch(() => null)) as { url?: string } | null;
        if (!cancelled && res.ok && data?.url) setSignedUrl(data.url);
        else if (!cancelled) setLoadError(true);
      } catch {
        if (!cancelled) setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file.id]);

  // 📄 PDF: عدّ الصفحات بـ pdfjs (نفس الـ worker بتاع النوتة) — best-effort.
  useEffect(() => {
    if (!isPdf || !signedUrl) return;
    let cancelled = false;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
        const data = new Uint8Array(await (await fetch(signedUrl)).arrayBuffer());
        const loaded = await pdfjs.getDocument({ data }).promise;
        if (cancelled) {
          void loaded.destroy();
          return;
        }
        setPageCount(loaded.numPages);
        void loaded.destroy();
      } catch {
        if (!cancelled) setPageCount(0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isPdf, signedUrl]);

  const canRenderPages = isPdf && pageCount > 0;

  return (
    <div
      dir="rtl"
      className="flex min-h-0 flex-col rounded-xl border border-[var(--rule)] bg-[var(--card-primary)]"
      aria-label={`الملف: ${file.name}`}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--rule)] px-3 py-2">
        <p className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-ink" title={file.name}>
          📄 {file.name}
        </p>
        {canRenderPages && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn btn-quiet text-[11px] px-2 py-1 disabled:opacity-40"
            >
              › السابقة
            </button>
            <span className="text-[11px] text-ink-soft">
              صفحة {page} من {pageCount}
            </span>
            <button
              type="button"
              disabled={page >= pageCount}
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              className="btn btn-quiet text-[11px] px-2 py-1 disabled:opacity-40"
            >
              التالية ‹
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          className="btn btn-quiet text-[11px] px-2 py-1"
          title="قفل عرض الملف — السبورة ترجع ملء الشاشة"
        >
          ✕ قفل
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-2">
        {canRenderPages ? (
          // eslint-disable-next-line @next/next/no-img-element -- صورة صفحة PDF مرسومة من السيرفر
          <img
            src={`/api/files/${file.id}/pages/${page}/image`}
            alt={`صفحة ${page} من ${file.name}`}
            className="mx-auto max-h-[70vh] w-auto max-w-full rounded-lg border border-[var(--rule)] bg-white object-contain"
            onError={() => setLoadError(true)}
          />
        ) : loadError ? (
          <p className="p-4 text-[12px] text-[var(--danger-ink)]">
            ⚠️ مقدرناش نعرض الملف هنا — الموديل بيشرح من محتواه على السبورة عادي.
          </p>
        ) : signedUrl ? (
          <div className="flex flex-col items-center gap-3 p-6 text-center">
            <p className="text-[12.5px] text-ink-soft">
              {isPdf && pageCount === 0
                ? "… بنعدّ صفحات الـ PDF"
                : "الملف بيُشرح من محتواه على السبورة — تقدر تفتحه جنبه تشوف النص بنفسه:"}
            </p>
            <a href={signedUrl} target="_blank" rel="noreferrer" className="btn text-[12px] px-4 py-2">
              🔗 افتح «{file.name}» في تاب جديد
            </a>
          </div>
        ) : (
          <p className="p-4 text-[12px] text-ink-soft">… بيجهّز رابط الملف</p>
        )}
      </div>
    </div>
  );
}
