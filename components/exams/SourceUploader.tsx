"use client";

/* ============================================================================
   📤 SourceUploader — رفع مصادر الرحلة (بستايل NotebookLM)
   ----------------------------------------------------------------------------
   جوه خطوة «ربط المصادر» في ويزارد الرحلة. الطالب يختار نوع المصدر:
     🎙️ تسجيل أو محاضرة صوتية (صوت/فيديو)
        → مسار التفريغ الموجود: upload-url → PUT مباشر → transcribe
        → المحاضرة بتتحفظ في مكتبته وبتترجع بمعرّفها (lectureId).
     📄 ملف محاضرة — PDF / سلايدات / Word
        → مسار الملفات الموجود: upload-ticket → PUT مباشر → complete
        → الملف بيتفهرس (صفحات + knowledge_base) وبيتسجّل كـ material
          في مساحة العمل، وبيترجع بمعرّفه (material.id).
   الاتنين بيفتحوا درس حقيقي من نفس بوابة /workspace/lesson/[id] —
   البوابة بتدعم النوعين (lectures أولًا ثم materials).

   إعادة استخدام كاملة للمسارات الموجودة — مفيش API جديد.
   الصدق: التفريغ بياخد وقت وله حد ٥ محاضرات/ساعة — بنقوله للطالب قبل
   ما يرفع، ومفيش شريط تقدّم مزيّف (النسبة بتاعة الرفع بس هي الحقيقية).
   ========================================================================== */

import { useCallback, useRef, useState } from "react";

type SourceKind = "audio" | "file";
type UploadStage = "uploading" | "transcribing" | "done" | "error";

interface UploadItem {
  name: string;
  kind: SourceKind;
  stage: UploadStage;
  /** نسبة الرفع الحقيقية (0-100) — بتتحدّث من الـXHR نفسه. */
  percent: number;
  message?: string;
}

/** رد تذكرة التفريغ — نفس عقد LectureTranscriber بالحرف. */
interface AudioTicketResponse {
  signedUrl?: string;
  token?: string;
  path?: string;
  ticketId?: string;
  secret?: string | null;
  error?: { code?: string; message?: string };
}

/** رد تذكرة ملفات المذاكرة — نفس عقد FileManager بالحرف. */
interface FileTicketResponse {
  ok?: boolean;
  fileId?: string;
  signedUrl?: string;
  error?: { code?: string; message?: string };
}

/** رد إقرار الملف — الـmaterial هو اللي بيفتح درس مساحة العمل. */
interface FileCompleteResponse {
  ok?: boolean;
  material?: { id: string; title: string } | null;
  error?: { code?: string; message?: string };
}

export interface UploadedSource {
  id: string;
  title: string;
  kind: SourceKind;
}

/** رفع مباشر للتخزين — مسار التفريغ بيستخدم x-upsert-token، مسار الملفات من غيره. */
function uploadDirect(
  signedUrl: string,
  token: string,
  file: File,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl, true);
    if (token) xhr.setRequestHeader("x-upsert-token", token);
    if (file.type) xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`upload_failed_${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error("upload_network_error"));
    xhr.ontimeout = () => reject(new Error("upload_timeout"));
    xhr.timeout = 4 * 60 * 60 * 1000; // ٤ ساعات — نفس سماحية المسار الأصلي.
    xhr.send(file);
  });
}

const STAGE_LABEL: Record<UploadStage, string> = {
  uploading: "بيترفع",
  transcribing: "بيتحوّل لنص — ممكن ياخد شوية",
  done: "اتضاف كمصدر ✓",
  error: "فشل",
};

const KIND_META: Record<SourceKind, { icon: string; label: string; hint: string; accept: string }> = {
  audio: {
    icon: "🎙️",
    label: "تسجيل أو محاضرة صوتية",
    hint: "صوت أو فيديو · بيتحوّل لنص وبيتضاف للمستويات على طول (التفريغ محدود: ٥ محاضرات في الساعة)",
    accept: "audio/*,video/*",
  },
  file: {
    icon: "📄",
    label: "ملف محاضرة — PDF · سلايدات · Word",
    hint: "الملف بيتفهرس صفحة بصفحة وبيتضاف للمستويات على طول — من غير تفريغ صوتي",
    accept: ".pdf,.ppt,.pptx,.doc,.docx,.txt",
  },
};

export function SourceUploader({
  onUploaded,
}: {
  onUploaded: (source: UploadedSource) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<SourceKind>("audio");
  const [items, setItems] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);

  const update = useCallback((name: string, patch: Partial<UploadItem>) => {
    setItems((prev) => prev.map((it) => (it.name === name ? { ...it, ...patch } : it)));
  }, []);

  /* ── مسار 🎙️ التفريغ — نفس المسار الأصلي بالحرف ── */
  const handleAudio = useCallback(
    async (file: File) => {
      update(file.name, { stage: "uploading", percent: 0, message: undefined });

      const ticketRes = await fetch("/api/lecture-transcription/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentType: file.type, size: file.size }),
      });
      const ticket = (await ticketRes.json().catch(() => null)) as AudioTicketResponse | null;
      if (!ticketRes.ok || !ticket?.signedUrl || !ticket.token || !ticket.path || !ticket.ticketId) {
        update(file.name, {
          stage: "error",
          message: ticket?.error?.message ?? "تعذر تجهيز الرفع — جرّب تاني.",
        });
        return;
      }

      try {
        await uploadDirect(ticket.signedUrl, ticket.token, file, (percent) =>
          update(file.name, { percent })
        );
      } catch {
        update(file.name, { stage: "error", message: "الرفع اتقطع — جرّب تاني." });
        return;
      }

      update(file.name, { stage: "transcribing", percent: 100 });
      const trRes = await fetch("/api/lecture-transcription/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: ticket.path,
          filename: file.name,
          size: file.size,
          ticketId: ticket.ticketId,
          ...(ticket.secret ? { secret: ticket.secret } : {}),
        }),
      });
      const tr = (await trRes.json().catch(() => null)) as
        | { saved?: boolean; lectureId?: string; lecture?: { id: string; title: string | null }; error?: { message?: string } }
        | null;
      if (!trRes.ok || !tr?.lectureId) {
        update(file.name, {
          stage: "error",
          message: tr?.error?.message ?? "التفريغ فشل — جرّب تاني بعد شوية.",
        });
        return;
      }

      update(file.name, { stage: "done", message: undefined });
      onUploaded({ id: tr.lectureId, title: tr.lecture?.title ?? file.name, kind: "audio" });
    },
    [onUploaded, update]
  );

  /* ── مسار 📄 الملفات — نفس مسار FileManager بالحرف ── */
  const handleFileDoc = useCallback(
    async (file: File) => {
      update(file.name, { stage: "uploading", percent: 0, message: undefined });

      const ticketRes = await fetch("/api/files/upload-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, size: file.size }),
      });
      const ticket = (await ticketRes.json().catch(() => null)) as FileTicketResponse | null;
      if (!ticketRes.ok || !ticket?.ok || !ticket.fileId || !ticket.signedUrl) {
        update(file.name, {
          stage: "error",
          message: ticket?.error?.message ?? "تعذر تجهيز الرفع — جرّب تاني.",
        });
        return;
      }

      try {
        await uploadDirect(
          ticket.signedUrl,
          // مسار الملفات مبيستخدمش x-upsert-token — نفس FileManager بالحرف.
          "",
          file,
          (percent) => update(file.name, { percent })
        );
      } catch {
        update(file.name, { stage: "error", message: "الرفع اتقطع — جرّب تاني." });
        return;
      }

      update(file.name, { stage: "transcribing", percent: 100 });
      const completeRes = await fetch("/api/files/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: ticket.fileId }),
      });
      const complete = (await completeRes.json().catch(() => null)) as FileCompleteResponse | null;
      if (!completeRes.ok || !complete?.ok || !complete.material?.id) {
        update(file.name, {
          stage: "error",
          message:
            complete?.error?.message ??
            "الملف اترفع بس مااتسجلش كمصدر — هتلاقيه في مساحة العمل، جرّب تاني.",
        });
        return;
      }

      update(file.name, { stage: "done", message: undefined });
      onUploaded({
        id: complete.material.id,
        title: complete.material.title || file.name,
        kind: "file",
      });
    },
    [onUploaded, update]
  );

  const onFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0 || busy) return;
      setBusy(true);
      const list = Array.from(files);
      setItems((prev) => [
        ...prev,
        ...list.map((f) => ({ name: f.name, kind, stage: "uploading" as UploadStage, percent: 0 })),
      ]);
      // بالتتابع مش متوازي: التفريغ محدود (٥/ساعة) والمتابعة أوضح للطالب.
      for (const f of list) {
        try {
          if (kind === "audio") await handleAudio(f);
          else await handleFileDoc(f);
        } catch {
          update(f.name, { stage: "error", message: "حصل خطأ غير متوقع." });
        }
      }
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    },
    [busy, handleAudio, handleFileDoc, kind, update]
  );

  const meta = KIND_META[kind];

  return (
    <div className="space-y-2">
      {/* منتقي نوع المصدر — الطالب بيختار: تسجيل ولا ملف محاضرة */}
      <div
        role="tablist"
        aria-label="نوع المصدر"
        className="grid grid-cols-2 gap-1 rounded-2xl border border-rule bg-paper-2 p-1"
      >
        {(Object.keys(KIND_META) as SourceKind[]).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={kind === k}
            disabled={busy}
            onClick={() => setKind(k)}
            className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
              kind === k
                ? "bg-emerald-500/15 text-emerald-700 shadow-sm dark:text-emerald-300"
                : "text-ink-soft hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            }`}
          >
            <span aria-hidden>{KIND_META[k].icon}</span> {KIND_META[k].label}
          </button>
        ))}
      </div>

      <label
        className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed px-4 py-5 text-center transition ${
          busy
            ? "border-rule opacity-60"
            : "border-emerald-500/40 hover:border-emerald-500 hover:bg-emerald-500/[0.04]"
        }`}
      >
        <span className="text-2xl" aria-hidden>
          {meta.icon}
        </span>
        <span className="text-sm font-bold text-ink">
          {busy ? "بيشتغل على ملفاتك…" : "ارفع من جهازك — هيبقى مصدر للرحلة تلقائيًا"}
        </span>
        <span className="text-xs text-ink-soft">{meta.hint}</span>
        <input
          ref={inputRef}
          type="file"
          accept={meta.accept}
          multiple
          disabled={busy}
          className="hidden"
          onChange={(e) => void onFiles(e.target.files)}
          aria-label={meta.label}
        />
      </label>

      {items.length > 0 && (
        <ul className="space-y-1.5" aria-label="حالة الملفات المرفوعة">
          {items.map((it) => (
            <li
              key={it.name}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                it.stage === "error"
                  ? "border-red-500/40 bg-red-500/5 text-red-600 dark:text-red-400"
                  : it.stage === "done"
                    ? "border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300"
                    : "border-rule bg-paper-2 text-ink"
              }`}
            >
              <span aria-hidden className="shrink-0">
                {KIND_META[it.kind].icon}
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold" title={it.name}>
                {it.name}
              </span>
              {it.stage === "uploading" && (
                <span className="mono text-[10px] text-ink-soft ltr-num tnum">{it.percent}%</span>
              )}
              <span className="shrink-0 font-bold">{STAGE_LABEL[it.stage]}</span>
              {it.message && <span className="min-w-0 flex-1 truncate text-[10px]">{it.message}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
