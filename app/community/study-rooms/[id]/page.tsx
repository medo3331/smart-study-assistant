"use client";

// ===========================================================================
// MAGICLY — Community C34: صفحة غرفة المذاكرة
// عدّاد بومودورو متزامن حي + الأعضاء المتصلين + شات الغرفة + نبض حضور
// ===========================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Crown, Loader2, Send, Timer, Users, X, Paperclip, ImagePlus, Mic, Square, FileText, Copy, Check, Clapperboard } from "lucide-react";
import type { StudyRoomMessageRow, StudyRoomMode, StudyRoomState } from "@/lib/community/types";
import RoomVoiceCall, { type SpeakerMap } from "@/components/community/RoomVoiceCall";
import RoomHostPanel from "@/components/community/RoomHostPanel";
import RoomFiles from "@/components/community/RoomFiles";
import { createClient } from "@/lib/supabase/client";

const MODE_AR: Record<StudyRoomMode, { label: string; emoji: string }> = {
  silent: { label: "صامتة — تركيز", emoji: "🤫" },
  questions: { label: "أسئلة سريعة", emoji: "❓" },
  challenge: { label: "تحدٍّ", emoji: "🏆" },
};

function fmtCountdown(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "الآن";
  if (mins < 60) return `منذ ${mins} د`;
  return new Date(iso).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
}

export default function StudyRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const [roomId, setRoomId] = useState<string | null>(null);
  const [state, setState] = useState<StudyRoomState | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // العدّاد الحي — يتزامن من الـstate كل poll
  const [now, setNow] = useState(Date.now());

  // الشات
  const [messages, setMessages] = useState<StudyRoomMessageRow[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // C35 — وسائط الشات: صور/ملفات/رسايل صوتية
  const [pendingMedia, setPendingMedia] = useState<{
    file: File;
    kind: "image" | "audio" | "file" | "video";
    previewUrl: string | null;
    duration?: number;
  } | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [codeCopied, setCodeCopied] = useState(false);
  // C36 — من بيتكلم دلوقتي في المكالمة
  const [speakingMap, setSpeakingMap] = useState<SpeakerMap>({});
  // C37 — تابات الغرفة: شات / سجل الملفات / إدارة (للمضيف)
  const [roomTab, setRoomTab] = useState<"chat" | "files" | "manage">("chat");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recSecondsRef = useRef(0);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void params.then((p) => setRoomId(p.id));
  }, [params]);

  useEffect(() => {
    void fetch("/api/community/profile")
      .then((r) => r.json())
      .then((d) => setMyId(d.success ? (d.profile?.user_id ?? null) : null))
      .catch(() => undefined);
  }, []);

  const loadState = useCallback(async (rid: string) => {
    try {
      const res = await fetch(`/api/community/study-rooms/${rid}`);
      if (!res.ok) {
        setError("الغرفة غير موجودة.");
        return;
      }
      const data = await res.json();
      if (data.success) setState(data.state);
    } catch {
      // تجاهل — المحاولة الجاية
    }
  }, []);

  const loadMessages = useCallback(async (rid: string) => {
    try {
      const last = messages.length > 0 ? messages[messages.length - 1].created_at : null;
      const url = `/api/community/study-rooms/${rid}/messages${last ? `?after=${encodeURIComponent(last)}` : ""}`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.success && data.messages?.length) {
        setMessages((prev) => {
          const merged = last ? [...prev, ...(data.messages as StudyRoomMessageRow[])] : (data.messages as StudyRoomMessageRow[]);
          const seen = new Set<string>();
          return merged.filter((m) => (seen.has(m.message_id) ? false : (seen.add(m.message_id), true)));
        });
      }
    } catch {
      // تجاهل
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- polling closure; messages used only for the `after` cursor
  }, []);

  // Polling: حالة كل 5 ثواني، شات كل 4 ثواني، عدّاد كل ثانية
  useEffect(() => {
    if (!roomId) return;
    void loadState(roomId).then(() => setLoading(false));
    void loadMessages(roomId);
    const st = setInterval(() => void loadState(roomId), 5_000);
    const mt = setInterval(() => void loadMessages(roomId), 2_000);
    const tt = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      clearInterval(st);
      clearInterval(mt);
      clearInterval(tt);
    };
  }, [roomId, loadState, loadMessages]);

  const isMember = state?.is_member ?? false;
  const isHost = Boolean(state && myId && state.room.host_id === myId);
  const session = state?.session ?? null;
  const secondsLeft = session ? Math.max(0, Math.floor((new Date(session.ends_at).getTime() - now) / 1000)) : null;

  // النبض كل 60 ثانية أثناء الجلسة (لأعضاء الغرفة)
  useEffect(() => {
    if (!roomId || !isMember) return;
    const beat = () => {
      void fetch(`/api/community/study-rooms/${roomId}/heartbeat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: 60 }),
      }).catch(() => undefined);
    };
    beat();
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [roomId, isMember]);

  // تمرير الشات لآخر رسالة — بس لو المستخدم قريب من الآخر أو هو اللي بعت
  const chatBoxRef = useRef<HTMLDivElement | null>(null);
  const justSentRef = useRef(false);
  useEffect(() => {
    const box = chatBoxRef.current;
    if (!box) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    if (nearBottom || justSentRef.current) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      justSentRef.current = false;
    }
  }, [messages.length]);

  const doAction = async (url: string, body?: Record<string, unknown>) => {
    if (actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        const codes: Record<string, string> = {
          room_full: "الغرفة كملت سعتها.",
          session_active: "فيه جلسة شغالة أصلًا.",
          host_only: "أنت مش مضيف الغرفة.",
          content_blocked: "المحتوى فيه عبارة مخالفة لقواعد المجتمع.",
        };
        setError(codes[data?.code] || data?.error || "الحركة مرفوضة.");
      }
      if (roomId) void loadState(roomId);
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setActionBusy(false);
    }
  };

  // عدّاد التسجيل الصوتي
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => {
      recSecondsRef.current += 1;
      setRecSeconds(recSecondsRef.current);
    }, 1000);
    return () => clearInterval(t);
  }, [recording]);

  const startRecording = async () => {
    if (recording || pendingMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
      chunksRef.current = [];
      recSecondsRef.current = 0;
      setRecSeconds(0);
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        if (blob.size > 0) {
          setPendingMedia({
            file: new File([blob], `voice-${Date.now()}.webm`, { type: "audio/webm" }),
            kind: "audio",
            previewUrl: null,
            duration: Math.max(1, recSecondsRef.current),
          });
        }
        setRecording(false);
      };
      recorderRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setError("مسموحناش ناخد المايك — اسمح بالميكروفون من المتصفح.");
    }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
    recorderRef.current = null;
  };

  const pickMedia = (file: File | undefined, kind: "image" | "file" | "video") => {
    if (!file) return;
    const maxBytes = kind === "image" ? 5 * 1024 * 1024 : kind === "video" ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(
        kind === "video"
          ? "الفيديو كبير — الحد الأقصى 100 MB (تسجيل شاشة قصير كفاية)."
          : "الملف كبير — الحد الأقصى 10 MB للملفات و5 MB للصور.",
      );
      return;
    }
    setPendingMedia({ file, kind, previewUrl: kind === "image" ? URL.createObjectURL(file) : null });
    setError(null);
  };

  const copyCode = async () => {
    if (!state?.room.invite_code) return;
    try {
      await navigator.clipboard.writeText(state.room.invite_code);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      // تجاهل
    }
  };

  const sendMessage = async () => {
    const text = draft.trim();
    if ((!text && !pendingMedia) || sending || !roomId) return;
    setSending(true);
    setDraft("");
    let mediaPayload: { url: string; kind: string } | null = null;
    try {
      if (pendingMedia) {
        setUploadingMedia(true);
        if (pendingMedia.kind === "video" && myId) {
          // C42 — فيديو (تسجيل شاشة الموبايل): رفع مباشر من المتصفح للتخزين
          // (بيypass حدود حجم الطلب على السيرفر — الباكت بيسمح لمجلد المستخدم)
          const supabase = createClient();
          const ext = pendingMedia.file.name.includes(".") ? pendingMedia.file.name.split(".").pop() : "mp4";
          const path = `${myId}/rooms/${roomId}/${crypto.randomUUID()}.${(ext || "mp4").replace(/[^a-zA-Z0-9]/g, "").slice(0, 8)}`;
          const { error: upError } = await supabase.storage.from("community").upload(path, pendingMedia.file, {
            contentType: pendingMedia.file.type || "video/mp4",
          });
          if (upError) {
            setError("تعذّر رفع الفيديو — جرّب تسجيل أقصر أو شبكة أحسن.");
            setDraft(text);
            return;
          }
          const { data: pub } = supabase.storage.from("community").getPublicUrl(path);
          mediaPayload = { url: pub.publicUrl, kind: "video" };
        } else {
          const fd = new FormData();
          fd.append("file", pendingMedia.file);
          const upRes = await fetch(`/api/community/study-rooms/${roomId}/upload`, { method: "POST", body: fd });
          const upData = await upRes.json().catch(() => null);
          if (!upRes.ok || !upData?.success) {
            setError(upData?.error || "تعذّر رفع الملف.");
            setDraft(text);
            return;
          }
          mediaPayload = { url: upData.url as string, kind: upData.kind as string };
        }
      }
      const res = await fetch(`/api/community/study-rooms/${roomId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: text,
          mediaUrl: mediaPayload?.url,
          mediaKind: mediaPayload?.kind,
          mediaName: pendingMedia?.file.name,
          mediaSize: pendingMedia?.file.size,
          mediaDuration: pendingMedia?.duration,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || "الرسالة ماتبعتش.");
        setDraft(text);
      } else {
        if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
        setPendingMedia(null);
        justSentRef.current = true;
        void loadMessages(roomId);
      }
    } catch {
      setDraft(text);
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setSending(false);
      setUploadingMedia(false);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto w-full max-w-3xl px-3 py-16 text-center" dir="rtl">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-marker" />
      </main>
    );
  }

  if (!state) {
    return (
      <main className="mx-auto w-full max-w-3xl px-3 py-16 text-center" dir="rtl">
        <p className="text-sm text-ink-soft">{error || "الغرفة غير موجودة."}</p>
        <Link href="/community/study-rooms" className="mt-3 inline-block text-sm font-bold text-marker hover:underline">
          ← رجوع للغرف
        </Link>
      </main>
    );
  }

  const modeInfo = MODE_AR[state.room.mode];
  const closed = state.room.status === "closed";

  // C41 — تجميع الرسايل: نفس الكاتب خلال 5 دقايق = فقرة واحدة + فاصل أيام
  const chatItems = (() => {
    const items: { m: StudyRoomMessageRow; showDay: boolean; showHeader: boolean }[] = [];
    let lastDay = "";
    let prevAuthor: string | null = null;
    let prevTime = 0;
    for (const m of messages) {
      const day = new Date(m.created_at).toDateString();
      const showDay = day !== lastDay;
      lastDay = day;
      const t = new Date(m.created_at).getTime();
      const showHeader = showDay || m.author_id !== prevAuthor || t - prevTime > 5 * 60_000;
      items.push({ m, showDay, showHeader });
      prevAuthor = m.author_id;
      prevTime = t;
    }
    return items;
  })();

  return (
    <main className="mx-auto w-full max-w-3xl px-3 py-5 sm:px-5 sm:py-8" dir="rtl">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-extrabold text-ink">
            {state.room.room_number ? <span className="text-ink-soft">#{state.room.room_number} </span> : null}
            {state.room.name}
          </h1>
          <p className="mt-0.5 text-xs text-ink-soft">
            {modeInfo.emoji} {modeInfo.label}
            {state.room.subject ? ` · 📚 ${state.room.subject}` : ""} · المضيف: {state.room.host_name || "طالب"}
          </p>
          {state.room.invite_code && (
            <button
              onClick={() => void copyCode()}
              className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-marker/10 px-2.5 py-0.5 text-[11px] font-bold text-marker transition hover:bg-marker/20"
              aria-label="نسخ كود الغرفة"
              title="دوس لنسخ الكود — شاركه مع صحابك"
            >
              {codeCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              كود الغرفة: {state.room.invite_code} {codeCopied ? "— اتنسخ ✅" : ""}
            </button>
          )}
        </div>
        <Link href="/community/study-rooms" className="shrink-0 text-xs text-ink-soft hover:text-marker">
          ← الغرف
        </Link>
      </header>

      {closed && (
        <div className="mb-4 rounded-2xl border border-rule bg-paper-2 p-4 text-center text-sm text-ink-soft">
          الغرفة اتقفلت من المضيف.
        </div>
      )}

      {/* العدّاد المتزامن — قلب الغرفة */}
      <div className="mb-4 rounded-2xl border border-rule bg-paper-2 p-6 text-center">
        {secondsLeft !== null && secondsLeft > 0 ? (
          <>
            <p className="text-[64px] font-extrabold leading-none tracking-tight text-marker tabular-nums">
              {fmtCountdown(secondsLeft)}
            </p>
            <p className="mt-2 text-sm text-ink-soft">
              🧠 {state.online_count > 1 ? `${state.online_count} طلاب بيذاكروا معاك دلوقتي` : "بتذاكر لوحدك في الغرفة دلوقتي — اللي يبص يدخل ويكمل معاك"}
            </p>
            {isHost && (
              <button
                onClick={() => void doAction(`/api/community/study-rooms/${state.room.room_id}/session`, { action: "stop" })}
                disabled={actionBusy}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" /> إيقاف الجلسة
              </button>
            )}
          </>
        ) : (
          <>
            <p className="text-3xl">🎯</p>
            <p className="mt-2 text-sm font-semibold text-ink">
              {state.online_count > 0 ? `${state.online_count} في الغرفة دلوقتي` : "مفيش حد متصل دلوقتي"}
            </p>
            {isHost && !closed && (
              <div className="mt-3 flex items-center justify-center gap-2">
                <button
                  onClick={() => void doAction(`/api/community/study-rooms/${state.room.room_id}/session`, { action: "start", durationMinutes: 25 })}
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-marker px-4 py-2 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
                >
                  <Timer className="h-3.5 w-3.5" /> ابدأ جلسة 25 دقيقة
                </button>
                <button
                  onClick={() => void doAction(`/api/community/study-rooms/${state.room.room_id}/session`, { action: "start", durationMinutes: 50 })}
                  disabled={actionBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-marker px-4 py-2 text-xs font-bold text-marker transition hover:bg-marker/10 disabled:opacity-50"
                >
                  <Timer className="h-3.5 w-3.5" /> جلسة 50 دقيقة
                </button>
              </div>
            )}
            {!isHost && (
              <p className="mt-2 text-xs text-ink-soft">المضيف هو اللي بيبدأ المؤقت — هيشتغل لك تلقائيًا.</p>
            )}
          </>
        )}
      </div>

      {/* المكالمة الصوتية الجماعية — واجهة منفصلة زي ديسكورد */}
      {isMember && myId && !closed && (
        <RoomVoiceCall roomId={state.room.room_id} myId={myId} members={state.members} onSpeakingChange={setSpeakingMap} />
      )}

      {/* انضمام/خروج */}
      {!closed && (
        <div className="mb-4 flex items-center gap-2">
          {!isMember ? (
            <button
              onClick={() => void doAction(`/api/community/study-rooms/${state.room.room_id}/join`)}
              disabled={actionBusy}
              className="rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
            >
              انضم للغرفة ({state.members.length}/{state.room.max_members})
            </button>
          ) : (
            !isHost && (
              <button
                onClick={() => void doAction(`/api/community/study-rooms/${state.room.room_id}/leave`)}
                disabled={actionBusy}
                className="rounded-xl border border-rule px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
              >
                خروج من الغرفة
              </button>
            )
          )}
          {isHost && (
            <button
              onClick={async () => {
                await fetch(`/api/community/study-rooms/${state.room.room_id}`, { method: "DELETE" });
                window.location.href = "/community/study-rooms";
              }}
              disabled={actionBusy}
              className="rounded-xl border border-rule px-4 py-2 text-sm font-semibold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
            >
              إغلاق الغرفة نهائيًا
            </button>
          )}
        </div>
      )}

      {/* تنبيهات المخالفات: تحذير ⚠️ / تقييد 🔒 — C38 */}
      {error && (error.startsWith("⚠️") || error.startsWith("🔒") ? (
        <div
          role="alert"
          className={`mb-3 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
            error.startsWith("🔒") ? "border-red-300 bg-red-50 text-red-700" : "border-amber-300 bg-amber-50 text-amber-800"
          }`}
        >
          <span className="text-lg leading-none">{error.startsWith("🔒") ? "🔒" : "⚠️"}</span>
          <span>{error.slice(2).trim()}</span>
        </div>
      ) : (
        <p className="mb-3 text-xs text-red-600">{error}</p>
      ))}

      {/* تابات الغرفة: شات / سجل الملفات / إدارة (للمضيف) */}
      <div className="mb-4 flex gap-2">
        {([
          ["chat", "💬 الشات"],
          ["files", "🗂️ سجل الملفات"],
          ...(isHost ? ([["manage", "⚙️ إدارة الغرفة"]] as const) : []),
        ] as const).map(([t, label]) => (
          <button
            key={t}
            onClick={() => setRoomTab(t)}
            className={`rounded-full border px-4 py-1.5 text-xs font-bold transition ${
              roomTab === t ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
            }`}
            aria-pressed={roomTab === t}
          >
            {label}
          </button>
        ))}
      </div>

      {roomTab === "manage" && isHost ? (
        <RoomHostPanel room={state.room} members={state.members} onRoomUpdated={() => roomId && void loadState(roomId)} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
          {roomTab === "chat" ? (
            <>
        {/* الشات */}
        <section className="rounded-2xl border border-rule bg-paper-2">
          <h2 className="border-b border-rule px-4 py-2.5 text-sm font-bold text-ink">شات الغرفة</h2>
          <div ref={chatBoxRef} className="h-96 overflow-y-auto px-4 py-3">
            {messages.length === 0 ? (
              <p className="pt-8 text-center text-xs text-ink-soft">
                {state.room.mode === "silent"
                  ? "غرفة صامتة — اكتب بس لما تحتاج حاجة بسرعة 🤫"
                  : "ابدأ الكلام — سؤال، تشجيع، أو ملخص سريع."}
              </p>
            ) : (
              chatItems.map(({ m, showDay, showHeader }) => (
                <div key={m.message_id}>
                  {showDay && (
                    <p className="my-3 text-center text-[10px] font-bold text-ink-soft">
                      <span className="rounded-full bg-paper px-3 py-1">
                        {new Date(m.created_at).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" })}
                      </span>
                    </p>
                  )}
                  <div className={`flex items-end gap-2 ${m.author_id === myId ? "flex-row-reverse" : ""} ${showHeader ? "mt-2" : "mt-0.5"}`}>
                    {showHeader ? (
                      m.author_avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.author_avatar} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
                      ) : (
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-marker/10 text-xs font-bold text-marker">
                          {(m.author_name || "؟").slice(0, 1)}
                        </span>
                      )
                    ) : (
                      <span className="w-7 shrink-0" aria-hidden="true" />
                    )}
                    <div className={`max-w-[78%] rounded-2xl px-3 py-1.5 ${m.author_id === myId ? "rounded-ee-sm bg-marker/10" : "rounded-es-sm bg-paper"}`}>
                      {showHeader && (
                        <p className="text-[11px] font-bold text-ink-soft">
                          {m.author_id === myId ? "أنت" : m.author_name || "طالب"}
                        </p>
                      )}
                      {m.media_kind === "image" && m.media_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.media_url} alt={m.media_name || "صورة"} className="mt-1 max-h-64 rounded-lg object-contain" />
                      )}
                      {m.media_kind === "audio" && m.media_url && (
                        <audio controls src={m.media_url} className="mt-1 h-9 w-56" preload="metadata" />
                      )}
                      {m.media_kind === "video" && m.media_url && (
                        <video controls src={m.media_url} className="mt-1 max-h-64 w-full rounded-lg" preload="metadata" />
                      )}
                      {m.media_kind === "file" && m.media_url && (
                        <a
                          href={m.media_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 flex items-center gap-2 rounded-lg border border-rule bg-paper-2 px-2.5 py-2 transition hover:border-marker"
                        >
                          <FileText className="h-4 w-4 shrink-0 text-marker" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-ink">{m.media_name || "ملف"}</span>
                            <span className="block text-[10px] text-ink-soft">
                              {m.media_size ? `${(m.media_size / 1024 / 1024).toFixed(1)} MB` : "اضغط للتحميل"}
                            </span>
                          </span>
                        </a>
                      )}
                      {m.body && <p className="break-words text-sm text-ink">{m.body}</p>}
                      <p className="mt-0.5 text-end text-[10px] text-ink-soft">{timeAgo(m.created_at)}</p>
                    </div>
                  </div>
                </div>
              ))
            )}

            <div ref={chatEndRef} />
          </div>
          {isMember && !closed ? (
            <div className="border-t border-rule p-3">
              {/* معاينة الوسائط المرفقة */}
              {pendingMedia && (
                <div className="mb-2 flex items-center gap-2 rounded-lg border border-marker/30 bg-marker/5 px-2.5 py-1.5">
                  {pendingMedia.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pendingMedia.previewUrl} alt="" className="h-10 w-10 rounded object-cover" />
                  ) : pendingMedia.kind === "audio" ? (
                    <Mic className="h-4 w-4 text-marker" />
                  ) : pendingMedia.kind === "video" ? (
                    <Clapperboard className="h-4 w-4 text-marker" />
                  ) : (
                    <FileText className="h-4 w-4 text-marker" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-xs text-ink">
                    {pendingMedia.kind === "audio"
                      ? `🎙️ تسجيل صوتي — ${pendingMedia.duration ?? 0} ثانية`
                      : pendingMedia.kind === "video"
                        ? `🎬 ${pendingMedia.file.name}`
                        : pendingMedia.file.name}
                  </span>
                  <button
                    onClick={() => {
                      if (pendingMedia.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
                      setPendingMedia(null);
                    }}
                    className="text-ink-soft hover:text-red-600"
                    aria-label="إزالة المرفق"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}
              {recording && (
                <p className="mb-2 flex items-center gap-2 text-xs font-bold text-red-600">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                  جارٍ التسجيل... {recSeconds} ثانية
                </p>
              )}
              <div className="flex gap-2">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void sendMessage();
                    }
                  }}
                  placeholder="اكتب رسالة..."
                  className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                  maxLength={500}
                  aria-label="رسالة الغرفة"
                />
                {/* صور */}
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/gif,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    pickMedia(e.target.files?.[0], "image");
                    e.target.value = "";
                  }}
                  aria-label="اختر صورة"
                />
                {/* ملفات + فيديوهات (تسجيل شاشة الموبايل) */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.doc,.docx,video/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    pickMedia(f, f && f.type.startsWith("video/") ? "video" : "file");
                    e.target.value = "";
                  }}
                  aria-label="اختر ملف أو فيديو"
                />
                <button
                  onClick={() => imageInputRef.current?.click()}
                  disabled={recording || Boolean(pendingMedia)}
                  className="inline-flex items-center justify-center rounded-xl border border-rule px-2.5 text-ink-soft transition hover:border-marker hover:text-marker disabled:opacity-40"
                  aria-label="إرسال صورة"
                >
                  <ImagePlus className="h-4 w-4" />
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={recording || Boolean(pendingMedia)}
                  className="inline-flex items-center justify-center rounded-xl border border-rule px-2.5 text-ink-soft transition hover:border-marker hover:text-marker disabled:opacity-40"
                  aria-label="إرفاق ملف"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  onClick={() => (recording ? stopRecording() : void startRecording())}
                  disabled={Boolean(pendingMedia) || sending || uploadingMedia}
                  className={`inline-flex items-center justify-center rounded-xl px-2.5 transition disabled:opacity-40 ${
                    recording ? "bg-red-500 text-white" : "border border-rule text-ink-soft hover:border-marker hover:text-marker"
                  }`}
                  aria-label={recording ? "إيقاف التسجيل" : "تسجيل رسالة صوتية"}
                >
                  {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                <button
                  onClick={() => void sendMessage()}
                  disabled={sending || uploadingMedia || (!draft.trim() && !pendingMedia)}
                  className="inline-flex items-center justify-center rounded-xl bg-marker px-3 text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
                  aria-label="إرسال"
                >
                  {sending || uploadingMedia ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
            </div>
          ) : (
            <p className="border-t border-rule p-3 text-center text-xs text-ink-soft">
              {isMember ? "" : "انضم للغرفة الأول عشان تتكلم."}
            </p>
          )}
        </section>

        {/* الأعضاء */}
        <aside className="rounded-2xl border border-rule bg-paper-2 p-4">
          <h2 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-ink">
            <Users className="h-4 w-4" /> في الغرفة ({state.members.length})
          </h2>
          <ul className="space-y-2">
            {state.members.map((m) => (
              <li key={m.user_id} className="flex items-center gap-2">
                <span
                  className={`relative shrink-0 rounded-full transition-all duration-200 ${
                    speakingMap[m.user_id] ? "scale-110 ring-[3px] ring-emerald-500 shadow-lg shadow-emerald-400/40" : ""
                  }`}
                >
                  {m.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-marker/10 text-xs font-bold text-marker">
                      {(m.display_name || "؟").slice(0, 1)}
                    </span>
                  )}
                  {m.online && <span className="absolute -bottom-0.5 -start-0.5 h-2.5 w-2.5 rounded-full border-2 border-paper-2 bg-emerald-500" />}
                  {speakingMap[m.user_id] && (
                    <span className="absolute -top-1.5 -end-1.5 text-[10px]" title="بيتكلم دلوقتي">
                      🗣️
                    </span>
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`flex items-center gap-1 truncate text-xs font-bold ${speakingMap[m.user_id] ? "text-emerald-600" : "text-ink"}`}>
                    {m.display_name || "طالب"}
                    {m.is_host && <Crown className="h-3 w-3 text-amber-500" />}
                  </p>
                  <p className="text-[10px] text-ink-soft">
                    ⏱️ {m.focus_minutes} دقيقة تركيز · ✅ {m.completed_sessions} جلسة
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </aside>
      </>
          ) : (
            <div className="lg:col-span-2">
              <RoomFiles roomId={state.room.room_id} />
            </div>
          )}
        </div>
      )}
    </main>
  );
}
