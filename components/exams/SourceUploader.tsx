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
     📝 لصق نص محاضرة ( NotebookLM )
        → /api/workspace/paste-source → material بنصها + تصنيف المادة
          (materials.subject) → نفس معرّف المادة وفتح الدرس.
   الاتنين بيفتحوا درس حقيقي من نفس بوابة /workspace/lesson/[id] —
   البوابة بتدعم النوعين (lectures أولًا ثم materials).

   إعادة استخدام كاملة للمسارات الموجودة — مفيش API جديد.
   الصدق: التفريغ بياخد وقت وله حد ٥ محاضرات/ساعة — بنقوله للطالب قبل
   ما يرفع، ومفيش شريط تقدّم مزيّف (النسبة بتاعة الرفع بس هي الحقيقية).
   ========================================================================== */

import { useCallback, useRef, useState } from "react";

type SourceKind = "audio" | "file" | "text";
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
    label: "تسجيل صوتي",
    hint: "صوت أو فيديو · بيتحوّل لنص وبيتضاف للمستويات على طول (التفريغ محدود: ٥ محاضرات في الساعة)",
    accept: "audio/*,video/*",
  },
  file: {
    icon: "📄",
    label: "ملف محاضرة",
    hint: "PDF · سلايدات · Word — الملف بيتفهرس صفحة بصفحة وبيتضاف للمستويات على طول — من غير تفريغ صوتي",
    accept: ".pdf,.ppt,.pptx,.doc,.docx,.txt",
  },
  text: {
    icon: "📝",
    label: "لصق نص",
    hint: "اكتب أو الصق نص المحاضرة — بيتسجل كمصدر ويتصنف على مادة الرحلة وبيتفتح درس على طول",
    accept: "",
  },
};

export function SourceUploader({
  onUploaded,
  subject,
}: {
  onUploaded: (source: UploadedSource) => void;
  /** مادة الرحلة — بتتصنف عليها النصوص الملصوقة (materials.subject). */
  subject?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<SourceKind>("audio");
  const [items, setItems] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteContent, setPasteContent] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);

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

  /* ── مسار 📝 اللصق — نص محاضرة كمصدر مصنّف على مادة الرحلة ── */
  const pasteSource = useCallback(async () => {
    const content = pasteContent.trim();
    if (content.length < 40) {
      setPasteError("النص قصير أوي — الصق محتوى محاضرة كامل (٤٠ حرف على الأقل).");
      return;
    }
    setPasteError(null);
    setBusy(true);
    const name = pasteTitle.trim() || "نص محاضرة";
    setItems((prev) =>
      prev.some((it) => it.name === name)
        ? prev
        : [...prev, { name, kind: "text" as SourceKind, stage: "transcribing" as UploadStage, percent: 100 }],
    );
    try {
      const res = await fetch("/api/workspace/paste-source", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: name, content, subject: subject?.trim() || undefined }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; material?: { id: string; title: string }; error?: { message?: string } }
        | null;
      if (!res.ok || !data?.ok || !data.material?.id) {
        update(name, {
          stage: "error",
          message: data?.error?.message ?? "تعذر حفظ النص — جرّب تاني.",
        });
        return;
      }
      update(name, { stage: "done", message: undefined });
      onUploaded({ id: data.material.id, title: data.material.title || name, kind: "file" });
      setPasteTitle("");
      setPasteContent("");
    } catch {
      update(name, { stage: "error", message: "حصل خطأ أثناء الحفظ." });
    } finally {
      setBusy(false);
    }
  }, [pasteContent, pasteTitle, subject, onUploaded, update]);

  const onFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0 || busy || kind === "text") return;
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
      {/* منتقي نوع المصدر — الطالب بيختار: تسجيل ولا ملف ولا نص ملصوق */}
      <div
        role="tablist"
        aria-label="نوع المصدر"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-rule bg-paper-2 p-1"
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

      {kind === "text" ? (
        /* 📝 نموذج اللصق — NotebookLM style */
        <div className="space-y-2 rounded-2xl border border-dashed border-emerald-500/40 px-4 py-4">
          <input
            type="text"
            value={pasteTitle}
            onChange={(e) => setPasteTitle(e.target.value)}
            maxLength={200}
            disabled={busy}
            placeholder="عنوان المحاضرة (اختياري — مثال: المحاضرة 3 — الشبكات)"
            aria-label="عنوان النص الملصوق"
            className="w-full rounded-xl border bg-transparent px-3 py-2 text-sm font-semibold outline-none transition focus:border-emerald-500/60"
          />
          <textarea
            value={pasteContent}
            onChange={(e) => setPasteContent(e.target.value)}
            disabled={busy}
            rows={5}
            placeholder="الصق نص المحاضرة هنا… (٤٠ حرف على الأقل، حتى ٢٠٠ ألف حرف)"
            aria-label="نص المحاضرة"
            className="w-full rounded-xl border bg-transparent px-3 py-2 text-sm leading-relaxed outline-none transition focus:border-emerald-500/60"
          />
          {pasteError && (
            <p className="text-xs text-red-600 dark:text-red-400">{pasteError}</p>
          )}
          <button
            type="button"
            onClick={() => void pasteSource()}
            disabled={busy || pasteContent.trim().length < 40}
            className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
          >
            {busy ? "بيتحفظ…" : "📝 أضف النص كمصدر للرحلة"}
          </button>
        </div>
      ) : (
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
      )}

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
