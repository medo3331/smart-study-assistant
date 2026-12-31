"use client";

// ===========================================================================
// MAGICLY — Community C37: سجل ملفات الغرفة — كل الصور/الصوت/الملفات
// محفوظ دايمًا حتى بعد قفل الغرفة (للأعضاء)
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2 } from "lucide-react";

type FileRow = {
  message_id: string;
  kind: "image" | "audio" | "file" | "video" | null;
  url: string | null;
  name: string | null;
  size: number | null;
  duration: number | null;
  caption: string | null;
  created_at: string;
  author_id: string;
  author_name: string;
};

export default function RoomFiles({ roomId }: { roomId: string }) {
  const [files, setFiles] = useState<FileRow[] | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/community/study-rooms/${roomId}/files`);
      const data = await res.json();
      setFiles(data.success ? data.files || [] : []);
    } catch {
      setFiles([]);
    }
  }, [roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (files === null) {
    return (
      <p className="flex items-center gap-2 text-sm text-ink-soft">
        <Loader2 className="h-4 w-4 animate-spin" /> جارٍ تحميل سجل الملفات...
      </p>
    );
  }

  if (files.length === 0) {
    return (
      <div className="rounded-2xl border border-rule bg-paper-2 p-8 text-center">
        <p className="text-sm font-semibold text-ink">مفيش ملفات لسه</p>
        <p className="mt-1 text-xs text-ink-soft">كل صورة أو ملف أو رسالة صوتية تتبعت في الغرفة هتظهر هنا للأبد.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-soft">🗂️ سجل محفوظ — {files.length} عنصر حتى لو الغرفة اتقفلت.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {files.map((f) => (
          <div key={f.message_id} className="overflow-hidden rounded-2xl border border-rule bg-paper-2">
            {f.kind === "image" && f.url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.url} alt={f.name || "صورة"} className="max-h-48 w-full object-cover" />
            )}
            {f.kind === "audio" && f.url && (
              <div className="p-3">
                <audio controls src={f.url} className="h-9 w-full" preload="metadata" />
              </div>
            )}
            {f.kind === "video" && f.url && (
              <div className="p-3">
                <video controls src={f.url} className="max-h-48 w-full rounded-lg" preload="metadata" />
              </div>
            )}
            {f.kind === "file" && f.url && (
              <a
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 p-3 transition hover:bg-paper"
              >
                <FileText className="h-5 w-5 shrink-0 text-marker" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-ink">{f.name || "ملف"}</span>
                  <span className="block text-[10px] text-ink-soft">
                    {f.size ? `${(f.size / 1024 / 1024).toFixed(1)} MB` : "اضغط للتحميل"}
                  </span>
                </span>
              </a>
            )}
            <div className="border-t border-rule px-3 py-2">
              <p className="text-[11px] font-bold text-ink-soft">
                {f.author_name} · {new Date(f.created_at).toLocaleDateString("ar-EG")}
              </p>
              {f.caption && <p className="mt-0.5 truncate text-xs text-ink">{f.caption}</p>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
