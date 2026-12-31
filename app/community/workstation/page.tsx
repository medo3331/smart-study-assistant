"use client";

// ===========================================================================
// MAGICLY — Community C43: ورشة العمل (Workstation / كافيه المذاكرة)
// لوحة حضور حيّة — شوف مين بيذاكر معاك دلوقتي من غير كلام، بس حماس.
// دوس على أي طالب: ملفه الشخصي / تحدي أسئلة / إضافة صديق
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Coffee, Loader2, UserPlus, Swords, User as UserIcon, LogIn, LogOut, X } from "lucide-react";

type Student = {
  user_id: string;
  name: string;
  public_user_code: string | null;
  avatar_url: string | null;
  faculty: string | null;
  university: string | null;
  subject: string;
  status: "studying" | "break";
  joined_at: string;
};

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "الآن";
  if (mins < 60) return `منذ ${mins} د`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `منذ ${h} س` : new Date(iso).toLocaleDateString("ar-EG");
}

export default function WorkstationPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [me, setMe] = useState<{ subject: string; status: string } | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // الانضمام
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState<"studying" | "break">("studying");
  const [joining, setJoining] = useState(false);

  // قائمة الإجراءات على كرت طالب
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/community/workstation");
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      setAuthed(true);
      const data = await res.json();
      if (data.success) {
        setStudents(data.students || []);
        setMe(data.me);
      }
    } catch {
      // تجاهل
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void fetch("/api/community/profile")
      .then((r) => r.json())
      .then((d) => setMyId(d.success ? (d.profile?.user_id ?? null) : null))
      .catch(() => undefined);
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  // نبض الحضور كل 60 ثانية mentre أنا في الورشة
  useEffect(() => {
    if (!me) return;
    const beat = () => {
      void fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: me.subject, status: me.status }),
      }).catch(() => undefined);
    };
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [me]);

  const join = async () => {
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: subject.trim() || "عام", status }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || "معرفناش ندخلك الورشة.");
      } else {
        setNotice("دخلت الورشة ☕ بصحتك — بص على الطلاب اللي بيذاكروا معاك!");
        setSubject("");
        void load();
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setJoining(false);
    }
  };

  const leave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/community/workstation", { method: "DELETE" });
      setMe(null);
      setNotice("خرجت من الورشة — نورتنا تاني anytime ☕");
      void load();
    } finally {
      setBusy(false);
    }
  };

  const addFriend = async (userId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/community/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request", target: userId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) setNotice("اتبعث طلب الصداقة ✅");
      else setError(data?.error || "معرفناش نبعت الطلب.");
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setBusy(false);
      setMenuFor(null);
    }
  };

  const challenge = async (userId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/community/workstation/${userId}/challenge`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) setNotice("اتبعث التحدي ⚔️ — استعد للكويز!");
      else setError(data?.error || "معرفناش نبعت التحدي.");
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setBusy(false);
      setMenuFor(null);
    }
  };

  return (
    <main className="mx-auto w-full max-w-4xl px-3 py-5 sm:px-5 sm:py-8" dir="rtl">
      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-100">
            <Coffee className="h-5 w-5 text-amber-700" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-ink">ورشة العمل ☕</h1>
            <p className="text-xs text-ink-soft">شوف مين بيذاكر معاك دلوقتي — من غير كلام، بس حماس.</p>
          </div>
        </div>
        <Link href="/community" className="shrink-0 text-xs text-ink-soft hover:text-marker">
          ← المجتمع
        </Link>
      </header>

      {!authed ? (
        <div className="rounded-2xl border border-rule bg-paper-2 p-6 text-center">
          <p className="text-sm text-ink-soft">سجّل دخولك عشان تشوف الورشة وتدخلها.</p>
          <Link href="/login?next=/community/workstation" className="mt-3 inline-block text-sm font-bold text-marker hover:underline">
            تسجيل الدخول
          </Link>
        </div>
      ) : (
        <>
          {/* انضمام / خروج */}
          {!me ? (
            <div className="mb-5 rounded-2xl border border-rule bg-paper-2 p-4">
              <p className="mb-3 text-sm font-bold text-ink">🎒 عايز تنضم للورشة؟</p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void join();
                  }}
                  placeholder="بتذاكر إيه دلوقتي؟ (مادة)"
                  className="min-w-40 flex-1 rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                  maxLength={40}
                  aria-label="المادة اللي بتذاكرها"
                />
                <button
                  onClick={() => setStatus((s) => (s === "studying" ? "break" : "studying"))}
                  className={`rounded-full border px-3 py-2 text-xs font-bold transition ${
                    status === "studying" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-amber-300 bg-amber-50 text-amber-700"
                  }`}
                  aria-pressed={status === "break"}
                >
                  {status === "studying" ? "🧠 بيذاكر" : "☕ في استراحة"}
                </button>
                <button
                  onClick={() => void join()}
                  disabled={joining}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
                >
                  {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                  ادخل الورشة
                </button>
              </div>
            </div>
          ) : (
            <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-marker/30 bg-marker/5 p-4">
              <p className="flex-1 text-sm font-bold text-ink">
                أنت في الورشة — {me.status === "break" ? "☕ في استراحة" : "🧠 بتذاكر"}: {me.subject}
              </p>
              <button
                onClick={() => void leave()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rule px-3 py-1.5 text-xs font-bold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" /> خروج
              </button>
            </div>
          )}

          {notice && <p className="mb-3 text-xs font-bold text-emerald-600">{notice}</p>}
          {error && <p className="mb-3 text-xs text-red-600">{error}</p>}

          {/* اللوحة */}
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-ink">
              🟢 متصلين دلوقتي ({students.length})
            </h2>
            <p className="text-[11px] text-ink-soft">دوس على أي كارت للاختيارات</p>
          </div>

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-ink-soft">
              <Loader2 className="h-4 w-4 animate-spin" /> جارٍ تحميل الورشة...
            </p>
          ) : students.length === 0 ? (
            <div className="rounded-2xl border border-rule bg-paper-2 p-8 text-center">
              <p className="text-sm font-semibold text-ink">الورشة هادية دلوقتي ☕</p>
              <p className="mt-1 text-xs text-ink-soft">ادخل أنت وأول طالب هيشوفك — والحماس بيعدي.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {students.map((s) => {
                const isMe = s.user_id === myId;
                const menuOpen = menuFor === s.user_id;
                return (
                  <div key={s.user_id} className="relative">
                    <button
                      onClick={() => setMenuFor(menuOpen ? null : s.user_id)}
                      className={`w-full rounded-2xl border p-3 text-center transition hover:border-marker ${
                        isMe ? "border-marker/50 bg-marker/5" : "border-rule bg-paper-2"
                      }`}
                      aria-expanded={menuOpen}
                      aria-label={`خيارات ${s.name}`}
                    >
                      <span className="relative mx-auto mb-2 block w-fit">
                        {s.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={s.avatar_url} alt="" className="h-14 w-14 rounded-full object-cover" />
                        ) : (
                          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-marker/10 text-lg font-bold text-marker">
                            {s.name.slice(0, 1)}
                          </span>
                        )}
                        <span className="absolute -bottom-0.5 -end-0.5 h-3.5 w-3.5 rounded-full border-2 border-paper-2 bg-emerald-500" />
                      </span>
                      <p className="truncate text-xs font-bold text-ink">
                        {s.name}
                        {isMe ? " (أنت)" : ""}
                      </p>
                      {s.faculty && <p className="mt-0.5 truncate text-[10px] text-ink-soft">🏛️ {s.faculty}</p>}
                      {!s.faculty && s.university && <p className="mt-0.5 truncate text-[10px] text-ink-soft">🏫 {s.university}</p>}
                      <p className="mt-1.5 inline-block rounded-full bg-marker/10 px-2 py-0.5 text-[10px] font-bold text-marker">
                        📚 {s.subject}
                      </p>
                      <p className="mt-1 text-[10px] text-ink-soft">
                        {s.status === "break" ? "☕ استراحة" : "🧠 بيذاكر"} · {timeAgo(s.joined_at)}
                      </p>
                    </button>

                    {/* قائمة الإجراءات */}
                    {menuOpen && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setMenuFor(null)} aria-hidden="true" />
                        <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-xl border border-rule bg-paper-2 p-1.5 shadow-lg">
                          <Link
                            href={`/u/${s.public_user_code ?? s.user_id}`}
                            className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper"
                            onClick={() => setMenuFor(null)}
                          >
                            <UserIcon className="h-3.5 w-3.5" /> الملف الشخصي
                          </Link>
                          {!isMe && (
                            <>
                              <button
                                onClick={() => void challenge(s.user_id)}
                                disabled={busy}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper disabled:opacity-50"
                              >
                                <Swords className="h-3.5 w-3.5" /> تحدي أسئلة
                              </button>
                              <button
                                onClick={() => void addFriend(s.user_id)}
                                disabled={busy}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-paper disabled:opacity-50"
                              >
                                <UserPlus className="h-3.5 w-3.5" /> إضافة صديق
                              </button>
                            </>
                          )}
                          {isMe && (
                            <button
                              onClick={() => setMenuFor(null)}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-ink-soft"
                            >
                              <X className="h-3.5 w-3.5" /> إغلاق
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </main>
  );
}
