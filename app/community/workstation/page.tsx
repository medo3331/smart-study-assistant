"use client";

// ===========================================================================
// MAGICLY — Community C44: كافيه المذاكرة (Study Cafe)
// scene كافيه حيّ: شخصيات الطلبة بتتحرك + ويتر بيشيل الصواني + بيانو
// + مشروبات ببخار + كروت تفاعلية (ملف / تحدي / صداقة)
// ===========================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Coffee, Loader2, UserPlus, Swords, User as UserIcon, LogIn, LogOut, X } from "lucide-react";
import { startCafeAmbience } from "@/lib/cafe/sounds";

type Student = {
  user_id: string;
  name: string;
  public_user_code: string | null;
  avatar_url: string | null;
  faculty: string | null;
  university: string | null;
  subject: string;
  status: "studying" | "break";
  drink: keyof typeof DRINKS;
  joined_at: string;
};

const DRINKS = {
  qahwa: { emoji: "☕", label: "قهوة" },
  shay: { emoji: "🍵", label: "شاي" },
  nescafe: { emoji: "🥤", label: "نسكافيه" },
  orange: { emoji: "🍊", label: "عصير" },
  water: { emoji: "💧", label: "مية" },
} as const;

const CAFE_CSS = `
@keyframes cafe-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes cafe-steam { 0% { opacity: .0; transform: translateY(0) scale(.8); } 30% { opacity: .8; } 100% { opacity: 0; transform: translateY(-10px) scale(1.2); } }
@keyframes cafe-waiter { 0% { transform: translateX(0); } 50% { transform: translateX(120px); } 100% { transform: translateX(0); } }
@keyframes cafe-note { 0% { opacity: 0; transform: translateY(4px) rotate(-8deg); } 30% { opacity: 1; } 100% { opacity: 0; transform: translateY(-14px) rotate(10deg); } }
.cafe-bob { animation: cafe-bob 3.2s ease-in-out infinite; }
.cafe-steam { animation: cafe-steam 2.4s ease-out infinite; }
.cafe-waiter { animation: cafe-waiter 14s ease-in-out infinite; }
.cafe-note { animation: cafe-note 2.8s ease-out infinite; }
@keyframes cafe-snow { 0% { transform: translateY(-10px); opacity: 0; } 10% { opacity: 1; } 100% { transform: translateY(340px) translateX(24px); opacity: 0; } }
@keyframes cafe-lantern { 0%,100% { transform: translateY(0) rotate(-3deg); } 50% { transform: translateY(8px) rotate(3deg); } }
@keyframes cafe-twinkle { 0%,100% { opacity: .2; } 50% { opacity: 1; } }
.cafe-snow { animation: cafe-snow linear infinite; }
.cafe-lantern { animation: cafe-lantern 4s ease-in-out infinite; }
.cafe-twinkle { animation: cafe-twinkle 2s ease-in-out infinite; }
`;

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "الآن";
  if (mins < 60) return `منذ ${mins} د`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `منذ ${h} س` : new Date(iso).toLocaleDateString("ar-EG");
}

export default function WorkstationPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [me, setMe] = useState<{ subject: string; status: string; drink: keyof typeof DRINKS } | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState<"studying" | "break">("studying");
  const [drink, setDrink] = useState<keyof typeof DRINKS>("qahwa");
  const [joining, setJoining] = useState(false);

  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // C45 — ديكور مواسم + صوت + طلبيات + فعاليات
  const [decor, setDecor] = useState<"none" | "winter" | "ramadan">("none");
  const [orders, setOrders] = useState<{ id: string; drink: keyof typeof DRINKS; status: string }[]>([]);
  const [events, setEvents] = useState<{ id: string; title: string; description: string | null; starts_at: string; ends_at: string }[]>([]);
  const [soundOn, setSoundOn] = useState(false);
  const ambienceRef = useRef<ReturnType<typeof startCafeAmbience> | null>(null);
  const [orderDrink, setOrderDrink] = useState<keyof typeof DRINKS>("qahwa");
  const [ordering, setOrdering] = useState(false);
  const onDark = decor === "ramadan";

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
        setDecor(data.decor ?? "none");
        setOrders(data.orders || []);
        setEvents(data.events || []);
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

  useEffect(() => {
    if (!me) return;
    const beat = () => {
      void fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: me.subject, status: me.status, drink: me.drink }),
      }).catch(() => undefined);
    };
    const t = setInterval(beat, 60_000);
    return () => clearInterval(t);
  }, [me]);

  // C45 — المؤثرات الصوتية حسب الديكور (بتبتدي بدوسة زرار المتصفح)
  useEffect(() => {
    if (!soundOn || (decor !== "ramadan" && decor !== "winter")) {
      ambienceRef.current?.stop();
      ambienceRef.current = null;
      return;
    }
    ambienceRef.current = startCafeAmbience(decor);
    return () => {
      ambienceRef.current?.stop();
      ambienceRef.current = null;
    };
  }, [soundOn, decor]);

  // C45 — طلب من الويتر
  const orderFromWaiter = async () => {
    if (ordering || !me) return;
    setOrdering(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "order", drink: orderDrink }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setNotice(`🧑‍🍳 طلبك اتبعت — الويتر في الطريق (${DRINKS[orderDrink].label})!`);
        void load();
      } else {
        setError(data?.error || "معرفناش نرسل الطلب.");
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setOrdering(false);
    }
  };

  const join = async () => {
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      const res = await fetch("/api/community/workstation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: subject.trim() || "عام", status, drink }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || "معرفناش ندخلك الكافيه.");
      } else {
        setNotice("دخلت الكافيه ☕ بصحتك — بص على أصحابك اللي بيذاكروا معاك!");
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
      setNotice("خرجت من الكافيه — نورتنا تاني anytime ☕");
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
      <style>{CAFE_CSS}</style>

      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-100">
            <Coffee className="h-5 w-5 text-amber-700" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-ink">كافيه المذاكرة ☕</h1>
            <p className="text-sm text-ink-soft">قعدة مذاكرة جماعية — شوف أصحابك وبيشربوا إيه دلوقتي.</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* C45 — تأثيرات صوتية */}
          <button
            onClick={() => setSoundOn((v) => !v)}
            className={`rounded-full border px-2.5 py-1 text-xs transition ${
              soundOn ? "border-marker bg-marker/10" : "border-rule bg-paper text-ink-soft hover:border-marker"
            }`}
            aria-pressed={soundOn}
            title={soundOn ? "إيقاف المؤثرات الصوتية" : "تشغيل المؤثرات الصوتية"}
            aria-label={soundOn ? "إيقاف الصوت" : "تشغيل الصوت"}
          >
            {soundOn ? "🔇" : "🔊"}
          </button>
          <Link href="/community" className="text-xs text-ink-soft hover:text-marker">
            ← المجتمع
          </Link>
        </div>
      </header>

      {!authed ? (
        <div className="rounded-2xl border border-rule bg-paper-2 p-6 text-center">
          <p className="text-sm text-ink-soft">سجّل دخولك عشان تدخل الكافيه.</p>
          <Link href="/login?next=/community/workstation" className="mt-3 inline-block text-sm font-bold text-marker hover:underline">
            تسجيل الدخول
          </Link>
        </div>
      ) : (
        <>
          {/* انضمام / خروج */}
          {!me ? (
            <div className="mb-5 rounded-2xl border border-rule bg-paper-2 p-4">
              <p className="mb-3 text-sm font-bold text-ink">🎒 عايز تقعد في الكافيه؟</p>
              <div className="space-y-2.5">
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void join();
                  }}
                  placeholder="بتذاكر إيه دلوقتي؟ (مادة)"
                  className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                  maxLength={40}
                  aria-label="المادة اللي بتذاكرها"
                />
                <div className="flex flex-wrap items-center gap-2">
                  {(Object.keys(DRINKS) as (keyof typeof DRINKS)[]).map((d) => (
                    <button
                      key={d}
                      onClick={() => setDrink(d)}
                      className={`rounded-full border px-2.5 py-1.5 text-xs font-semibold transition ${
                        drink === d ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                      }`}
                      aria-pressed={drink === d}
                    >
                      {DRINKS[d].emoji} {DRINKS[d].label}
                    </button>
                  ))}
                  <button
                    onClick={() => setStatus((s) => (s === "studying" ? "break" : "studying"))}
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                      status === "studying" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-amber-300 bg-amber-50 text-amber-700"
                    }`}
                    aria-pressed={status === "break"}
                  >
                    {status === "studying" ? "🧠 بيذاكر" : "☕ في استراحة"}
                  </button>
                </div>
                <button
                  onClick={() => void join()}
                  disabled={joining}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
                >
                  {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
                  ادخل الكافيه
                </button>
              </div>
            </div>
          ) : (
            <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-marker/30 bg-marker/5 p-4">
              <p className="flex-1 text-sm font-bold text-ink">
                أنت في الكافيه — {DRINKS[me.drink]?.emoji} {DRINKS[me.drink]?.label} · {me.status === "break" ? "☕ استراحة" : "🧠 بتذاكر"}: {me.subject}
              </p>
              <button
                onClick={() => void leave()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rule px-3 py-1.5 text-xs font-bold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" /> خروج
              </button>
              {/* C45 — طلب من الويتر */}
              <div className="flex w-full flex-wrap items-center gap-2 border-t border-marker/20 pt-2">
                <span className="text-xs font-bold text-ink">🧑‍🍳 اطلب من الويتر:</span>
                <select
                  value={orderDrink}
                  onChange={(e) => setOrderDrink(e.target.value as keyof typeof DRINKS)}
                  className="rounded-lg border border-rule bg-paper px-2 py-1 text-xs text-ink"
                  aria-label="المشروب"
                >
                  {(Object.keys(DRINKS) as (keyof typeof DRINKS)[]).map((d) => (
                    <option key={d} value={d}>
                      {DRINKS[d].emoji} {DRINKS[d].label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => void orderFromWaiter()}
                  disabled={ordering}
                  className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {ordering ? "..." : "اطلب"}
                </button>
                {orders
                  .filter((o) => o.status === "pending")
                  .map((o) => (
                    <span key={o.id} className="text-xs font-semibold text-amber-800">
                      {DRINKS[o.drink]?.emoji} في الطريق...
                    </span>
                  ))}
                {orders
                  .filter((o) => o.status === "served")
                  .slice(0, 2)
                  .map((o) => (
                    <span key={o.id} className="text-xs font-semibold text-emerald-700">
                      {DRINKS[o.drink]?.emoji} وصلت ✅
                    </span>
                  ))}
              </div>
            </div>
          )}

          {notice && <p className="mb-3 text-sm font-bold text-emerald-600">{notice}</p>}
          {error && <p className="mb-3 text-sm text-red-600">{error}</p>}

          {/* ── scene الكافيه ── */}
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-ink">🟢 متصلين دلوقتي ({students.length})</h2>
            <p className="text-xs text-ink-soft">دوس على أي شخصية للاختيارات</p>
          </div>

          {/* C45 — فعاليات الكافيه */}
          {events.length > 0 && (
            <div className="mb-4 space-y-2">
              {events.map((ev) => {
                const now = Date.now();
                const active = now >= Date.parse(ev.starts_at) && now <= Date.parse(ev.ends_at);
                return (
                  <div key={ev.id} className="rounded-2xl border border-purple-200 bg-purple-50 p-3">
                    <p className="text-base font-bold text-purple-900">
                      {active ? "🔴 جاري الآن: " : "📅 "}
                      {ev.title}
                    </p>
                    {ev.description && <p className="mt-0.5 text-sm text-purple-800">{ev.description}</p>}
                    <p className="mt-1 text-xs text-purple-700">
                      {new Date(ev.starts_at).toLocaleString("ar-EG", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
                      {" — "}
                      {new Date(ev.ends_at).toLocaleString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <div
            className={`relative overflow-hidden rounded-3xl border-2 p-6 min-h-[420px] ${
              decor === "ramadan"
                ? "border-purple-300 bg-gradient-to-b from-purple-900 via-indigo-900 to-purple-800"
                : decor === "winter"
                  ? "border-sky-200 bg-gradient-to-b from-sky-100 via-indigo-100 to-sky-200"
                  : "border-amber-200 bg-gradient-to-b from-amber-100 via-orange-100 to-amber-200"
            }`}
          >
            {/* C45 — ديكورات المواسم */}
            {decor === "winter" && (
              <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
                {Array.from({ length: 10 }).map((_, i) => (
                  <span
                    key={i}
                    className="cafe-snow absolute top-0 text-2xl"
                    style={{ left: `${(i * 7) % 100}%`, animationDuration: `${4 + (i % 5)}s`, animationDelay: `${i * 0.7}s` }}
                  >
                    ❄️
                  </span>
                ))}
              </div>
            )}
            {decor === "ramadan" && (
              <>
                <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <span
                      key={i}
                      className="cafe-twinkle absolute text-xs text-amber-200"
                      style={{ left: `${(i * 11) % 100}%`, top: `${8 + ((i * 13) % 40)}%`, animationDelay: `${i * 0.4}s` }}
                    >
                      ✦
                    </span>
                  ))}
                </div>
                <span className="cafe-lantern absolute top-2 start-3 z-10 text-4xl" aria-hidden="true">
                  🏮
                </span>
                <span className="absolute top-2 end-3 z-10 text-4xl" aria-hidden="true">
                  🌙
                </span>
                <span className="absolute top-2 start-1/2 z-10 -translate-x-1/2 rounded-full bg-purple-700/90 px-4 py-1.5 text-xs font-bold text-amber-200">
                  🌙 رمضان كريم
                </span>
              </>
            )}
            {/* الكاونتر والمشروبات */}
            <div className="mb-3 flex items-center justify-between rounded-2xl border border-amber-300 bg-white/80 px-5 py-4">
              <p className="text-sm font-bold text-amber-900">🛎️ كاونتر الكافيه</p>
              <div className="flex items-center gap-4 text-3xl">
                {(Object.keys(DRINKS) as (keyof typeof DRINKS)[]).map((d, i) => (
                  <span key={d} className="relative inline-block" title={DRINKS[d].label}>
                    {DRINKS[d].emoji}
                    <span className="cafe-steam absolute -top-2 start-1/2 text-sm" style={{ animationDelay: `${i * 0.5}s` }}>
                      ~
                    </span>
                  </span>
                ))}
              </div>
            </div>

            {/* البيانو + الويتر */}
            <div className="mb-3 flex items-center justify-between">
              <div className="relative text-5xl" title="بيانو الكافيه">
                🎹
                <span className="cafe-note absolute -top-3 start-2 text-lg text-amber-600">♪</span>
                <span className="cafe-note absolute -top-4 start-6 text-base text-amber-500" style={{ animationDelay: "1.2s" }}>
                  ♫
                </span>
              </div>
              <div className="cafe-waiter text-4xl" title="الويتر بيخدم">
                🧑‍🍳🍽️
              </div>
            </div>

            {/* شخصيات الطلبة */}
            {loading ? (
              <p className="flex items-center gap-2 py-6 text-sm text-ink-soft">
                <Loader2 className="h-4 w-4 animate-spin" /> جارٍ تحميل الكافيه...
              </p>
            ) : students.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-base font-semibold text-ink">الكافيه فاضي دلوقتي ☕</p>
                <p className="mt-1 text-sm text-ink-soft">ادخل أنت وأول قعدة هتبدأ — والحماس بيعدي.</p>
              </div>
            ) : (
              <div className="flex flex-wrap items-end gap-x-6 gap-y-5 py-3">
                {students.map((s, i) => {
                  const isMe = s.user_id === myId;
                  const menuOpen = menuFor === s.user_id;
                  return (
                    <div key={s.user_id} className="relative">
                      <button
                        onClick={() => setMenuFor(menuOpen ? null : s.user_id)}
                        className="group flex w-28 flex-col items-center"
                        aria-expanded={menuOpen}
                        aria-label={`خيارات ${s.name}`}
                      >
                        {/* الشخصية بتتحرك */}
                        <span className="cafe-bob relative block" style={{ animationDelay: `${i * 0.45}s` }}>
                          {s.avatar_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={s.avatar_url}
                              alt=""
                              className="h-20 w-20 rounded-full border-2 border-white object-cover shadow-md transition group-hover:scale-105"
                            />
                          ) : (
                            <span className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-white bg-marker/15 text-2xl font-bold text-marker shadow-md transition group-hover:scale-105">
                              {s.name.slice(0, 1)}
                            </span>
                          )}
                          <span className="absolute -bottom-0.5 -end-0.5 h-4 w-4 rounded-full border-2 border-white bg-emerald-500" />
                          {/* المشروب جنب الشخصية مع بخار */}
                          <span className="absolute -top-1 -start-3 text-2xl">
                            {DRINKS[s.drink]?.emoji ?? "☕"}
                            <span className="cafe-steam absolute -top-2 start-1/2 text-sm" style={{ animationDelay: `${i * 0.6}s` }}>
                              ~
                            </span>
                          </span>
                        </span>
                        <span className="mt-1.5 max-w-28 truncate rounded-full bg-white/90 px-2.5 py-1 text-xs font-bold text-ink shadow-sm">
                          {s.name}
                          {isMe ? " (أنت)" : ""}
                        </span>
                        <span className={`mt-1 max-w-28 truncate text-[11px] ${onDark ? "text-purple-100" : "text-amber-900"}`}>
                          {s.faculty || s.university || "📚"} · {s.subject}
                        </span>
                        <span className={`text-[11px] ${onDark ? "text-purple-200" : "text-amber-900/80"}`}>
                          {s.status === "break" ? "☕ استراحة" : "🧠 بيذاكر"} · {timeAgo(s.joined_at)}
                        </span>
                      </button>

                      {/* قائمة الإجراءات */}
                      {menuOpen && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => setMenuFor(null)} aria-hidden="true" />
                          <div className="absolute inset-x-0 top-full z-20 mt-1 w-40 rounded-xl border border-rule bg-paper-2 p-1.5 shadow-lg">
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
          </div>
        </>
      )}
    </main>
  );
}
