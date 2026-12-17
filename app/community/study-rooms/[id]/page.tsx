"use client";

// ===========================================================================
// MAGICLY — Community C34: صفحة غرفة المذاكرة
// عدّاد بومودورو متزامن حي + الأعضاء المتصلين + شات الغرفة + نبض حضور
// ===========================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Crown, Loader2, Send, Timer, Users, X } from "lucide-react";
import type { StudyRoomMessageRow, StudyRoomMode, StudyRoomState } from "@/lib/community/types";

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
    const mt = setInterval(() => void loadMessages(roomId), 4_000);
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

  // تمرير الشات لآخر رسالة
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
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

  const sendMessage = async () => {
    const text = draft.trim();
    if (!text || sending || !roomId) return;
    setSending(true);
    setDraft("");
    try {
      const res = await fetch(`/api/community/study-rooms/${roomId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || "الرسالة ماتبعتش.");
        setDraft(text);
      } else {
        void loadMessages(roomId);
      }
    } catch {
      setDraft(text);
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setSending(false);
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

  return (
    <main className="mx-auto w-full max-w-3xl px-3 py-5 sm:px-5 sm:py-8" dir="rtl">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-extrabold text-ink">{state.room.name}</h1>
          <p className="mt-0.5 text-xs text-ink-soft">
            {modeInfo.emoji} {modeInfo.label}
            {state.room.subject ? ` · 📚 ${state.room.subject}` : ""} · المضيف: {state.room.host_name || "طالب"}
          </p>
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

      {error && <p className="mb-3 text-xs text-red-600">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        {/* الشات */}
        <section className="rounded-2xl border border-rule bg-paper-2">
          <h2 className="border-b border-rule px-4 py-2.5 text-sm font-bold text-ink">شات الغرفة</h2>
          <div className="h-72 space-y-2.5 overflow-y-auto px-4 py-3">
            {messages.length === 0 ? (
              <p className="pt-8 text-center text-xs text-ink-soft">
                {state.room.mode === "silent"
                  ? "غرفة صامتة — اكتب بس لما تحتاج حاجة بسرعة 🤫"
                  : "ابدأ الكلام — سؤال، تشجيع، أو ملخص سريع."}
              </p>
            ) : (
              messages.map((m) => (
                <div key={m.message_id} className={`flex items-start gap-2 ${m.author_id === myId ? "flex-row-reverse" : ""}`}>
                  {m.author_avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.author_avatar} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-marker/10 text-xs font-bold text-marker">
                      {(m.author_name || "؟").slice(0, 1)}
                    </span>
                  )}
                  <div className={`max-w-[75%] rounded-xl px-3 py-1.5 ${m.author_id === myId ? "bg-marker/10" : "bg-paper"}`}>
                    <p className="text-[11px] font-bold text-ink-soft">
                      {m.author_id === myId ? "أنت" : m.author_name || "طالب"} · {timeAgo(m.created_at)}
                    </p>
                    <p className="break-words text-sm text-ink">{m.body}</p>
                  </div>
                </div>
              ))
            )}
            <div ref={chatEndRef} />
          </div>
          {isMember && !closed ? (
            <div className="flex gap-2 border-t border-rule p-3">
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
              <button
                onClick={() => void sendMessage()}
                disabled={sending || !draft.trim()}
                className="inline-flex items-center justify-center rounded-xl bg-marker px-3 text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
                aria-label="إرسال"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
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
                <span className="relative shrink-0">
                  {m.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-marker/10 text-xs font-bold text-marker">
                      {(m.display_name || "؟").slice(0, 1)}
                    </span>
                  )}
                  {m.online && <span className="absolute -bottom-0.5 -start-0.5 h-2.5 w-2.5 rounded-full border-2 border-paper-2 bg-emerald-500" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 truncate text-xs font-bold text-ink">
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
      </div>
    </main>
  );
}
