"use client";

// ===========================================================================
// MAGICLY — Community C34: قائمة غرف المذاكرة الحية
// غرف تركيز جماعية بمؤقت بومودورو متزامن — النبض المشترك اللي بيميّز ماجيكلي
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Brain, Loader2, Plus, Timer, Users, Hash, KeyRound } from "lucide-react";
import type { StudyRoomMode, StudyRoomRow } from "@/lib/community/types";

const CATEGORIES = ["الكل", "عام", "رياضة", "فيزياء", "كيمياء", "أحياء", "لغات", "عربي", "دراسات", "قرآن", "تقنية"];

const MODE_AR: Record<StudyRoomMode, { label: string; emoji: string; cls: string }> = {
  silent: { label: "صامتة — تركيز", emoji: "🤫", cls: "bg-indigo-100 text-indigo-700" },
  questions: { label: "أسئلة سريعة", emoji: "❓", cls: "bg-emerald-100 text-emerald-700" },
  challenge: { label: "تحدٍّ", emoji: "🏆", cls: "bg-purple-100 text-purple-700" },
};

function secondsLeft(iso: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
}

function fmtCountdown(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function StudyRoomsPage() {
  const [rooms, setRooms] = useState<StudyRoomRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // إنشاء غرفة
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("عام");
  const [mode, setMode] = useState<StudyRoomMode>("silent");
  const [maxMembers, setMaxMembers] = useState(20);
  const [creating, setCreating] = useState(false);

  // فلتر التصنيف + انضمام بالكود + أرشيف غرفي
  const [activeCategory, setActiveCategory] = useState("الكل");
  const [joinCode, setJoinCode] = useState("");
  const [joiningCode, setJoiningCode] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async (cat?: string, archived?: boolean) => {
    try {
      const q = archived ? "?archived=1" : cat && cat !== "الكل" ? `?category=${encodeURIComponent(cat)}` : "";
      const res = await fetch(`/api/community/study-rooms${q}`);
      if (res.status === 401) {
        setAuthed(false);
        setRooms([]);
        return;
      }
      setAuthed(true);
      const data = await res.json();
      setRooms(data.success ? data.rooms || [] : []);
    } catch {
      setRooms([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(undefined, showArchived);
    void fetch("/api/community/profile")
      .then((r) => r.json())
      .then((d) => setAuthed(Boolean(d.success)))
      .catch(() => undefined);
    // تحديث خفيف كل 10 ثواني — عدّادات حية
    const t = setInterval(() => void load(activeCategory, showArchived), 10_000);
    return () => clearInterval(t);
  }, [load, activeCategory, showArchived]);

  const createRoom = async () => {
    if (creating || !name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/community/study-rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), subject: subject.trim(), category, mode, maxMembers }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        window.location.href = `/community/study-rooms/${data.roomId}`;
      } else {
        setError(data.error || "معرفناش ننشئ الغرفة.");
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setCreating(false);
    }
  };

  const joinByCode = async () => {
    const code = joinCode.trim().toUpperCase();
    if (joiningCode || code.length < 4) return;
    setJoiningCode(true);
    setError(null);
    try {
      const res = await fetch("/api/community/study-rooms/join-by-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        window.location.href = `/community/study-rooms/${data.roomId}`;
      } else {
        setError(data.code === "not_found" ? "مفيش غرفة بالكود ده." : data.code === "room_full" ? "الغرفة كملت سعتها." : "معرفناش نضمتك للغرفة.");
      }
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
    } finally {
      setJoiningCode(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-3xl px-3 py-5 sm:px-5 sm:py-8" dir="rtl">
      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-marker/10">
            <Brain className="h-5 w-5 text-marker" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-ink">غرف المذاكرة</h1>
            <p className="text-xs text-ink-soft">ذاكر مع صحابك بنفس المؤقت — تركيز جماعي حي.</p>
          </div>
        </div>
        <Link href="/community" className="text-xs text-ink-soft hover:text-marker">
          ← المجتمع
        </Link>
      </header>

      {!authed ? (
        <div className="rounded-2xl border border-rule bg-paper-2 p-6 text-center">
          <p className="text-sm text-ink-soft">سجّل دخولك عشان تدخل غرف المذاكرة.</p>
          <Link href="/login?next=/community/study-rooms" className="mt-3 inline-block text-sm font-bold text-marker hover:underline">
            تسجيل الدخول
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl bg-marker px-4 py-2.5 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90"
            >
              <Plus className="h-4 w-4" /> اعمل غرفة مذاكرة
            </button>
            <div className="flex items-center gap-1.5 rounded-xl border border-rule bg-paper-2 px-2.5 py-1.5">
              <KeyRound className="h-3.5 w-3.5 text-marker" />
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void joinByCode();
                }}
                placeholder="كود غرفة"
                className="w-24 bg-transparent text-sm font-bold tracking-wider text-ink outline-none placeholder:font-normal placeholder:text-ink-soft"
                maxLength={12}
                aria-label="كود الغرفة"
              />
              <button
                onClick={() => void joinByCode()}
                disabled={joiningCode || joinCode.trim().length < 4}
                className="rounded-lg bg-marker px-2.5 py-1 text-xs font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-40"
              >
                {joiningCode ? "..." : "انضم"}
              </button>
            </div>
          </div>

          {/* فلتر التصنيفات + الأرشيف */}
          <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
            {!showArchived &&
              CATEGORIES.map((c) => (
                <button
                  key={c}
                  onClick={() => setActiveCategory(c)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                    activeCategory === c ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                  }`}
                  aria-pressed={activeCategory === c}
                >
                  {c}
                </button>
              ))}
            <button
              onClick={() => setShowArchived((v) => !v)}
              className={`ms-auto shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                showArchived ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
              }`}
              aria-pressed={showArchived}
            >
              🗄️ غرفي المؤرشفة
            </button>
          </div>

          {showCreate && (
            <div className="mb-5 space-y-3 rounded-2xl border border-rule bg-paper-2 p-4">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="اسم الغرفة — مثال: مراجعة فيزياء قبل الامتحان"
                className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                maxLength={60}
                aria-label="اسم الغرفة"
              />
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="المادة (اختياري) — فيزياء، رياضة..."
                className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
                maxLength={40}
                aria-label="المادة"
              />
              <div className="flex flex-wrap items-center gap-2">
                {(Object.keys(MODE_AR) as StudyRoomMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setMode(m)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      mode === m ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                    }`}
                    aria-pressed={mode === m}
                  >
                    {MODE_AR[m].emoji} {MODE_AR[m].label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-ink-soft">التصنيف:</span>
                {CATEGORIES.filter((c) => c !== "الكل").map((c) => (
                  <button
                    key={c}
                    onClick={() => setCategory(c)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      category === c ? "border-marker bg-marker/10 text-marker" : "border-rule bg-paper text-ink-soft hover:border-marker"
                    }`}
                    aria-pressed={category === c}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <label className="ms-auto flex items-center gap-2 text-xs text-ink-soft">
                السعة
                <select
                  value={maxMembers}
                  onChange={(e) => setMaxMembers(Number(e.target.value))}
                  className="rounded-lg border border-rule bg-paper px-2 py-1 text-xs text-ink"
                  aria-label="سعة الغرفة"
                >
                  {[10, 20, 30, 50].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-[11px] text-ink-soft">
                💡 أنت هتبقى مضيف الغرفة — وأنت اللي بتشغّل مؤقت الجلسة للكل (25 أو 50 دقيقة).
              </p>
              <button
                onClick={() => void createRoom()}
                disabled={creating || !name.trim()}
                className="inline-flex items-center gap-2 rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
              >
                {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                إنشاء الغرفة
              </button>
            </div>
          )}

          {error && <p className="mb-3 text-xs text-red-600">{error}</p>}

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-ink-soft">
              <Loader2 className="h-4 w-4 animate-spin" /> جارٍ تحميل الغرف...
            </p>
          ) : rooms.length === 0 ? (
            <div className="rounded-2xl border border-rule bg-paper-2 p-8 text-center">
              <p className="text-sm font-semibold text-ink">مفيش غرف مفتوحة دلوقتي</p>
              <p className="mt-1 text-xs text-ink-soft">كوّن أول غرفة وابدأ جلسة — صحابك هينضموا لك.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {rooms.map((r) => {
                const left = secondsLeft(r.session_ends_at);
                const modeInfo = MODE_AR[r.mode];
                return (
                  <Link
                    key={r.room_id}
                    href={`/community/study-rooms/${r.room_id}`}
                    className="block rounded-2xl border border-rule bg-paper-2 p-4 transition hover:border-marker"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">
                          {r.room_number ? <span className="text-ink-soft">#{r.room_number} </span> : null}
                          {r.name}
                          {r.invite_code && (
                            <span className="ms-2 inline-flex items-center gap-1 rounded-full bg-marker/10 px-2 py-0.5 text-[10px] font-bold text-marker">
                              <Hash className="h-2.5 w-2.5" />
                              {r.invite_code}
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-soft">
                          {r.category !== "عام" ? `🏷️ ${r.category}${r.subject ? " · " : ""}` : ""}
                          {r.subject ? `📚 ${r.subject}` : ""}
                        </p>
                        <p className="mt-1 text-[11px] text-ink-soft">المضيف: {r.host_name || "طالب"}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${modeInfo.cls}`}>
                        {modeInfo.emoji} {modeInfo.label}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-4 text-xs text-ink-soft">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" />
                        {r.member_count}/{r.max_members}
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        {r.online_count} متصل الآن
                      </span>
                      {left !== null && left > 0 && (
                        <span className="inline-flex items-center gap-1 font-bold text-marker">
                          <Timer className="h-3.5 w-3.5" />
                          جلسة شغالة — {fmtCountdown(left)}
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </>
      )}
    </main>
  );
}
