"use client";

// ===========================================================================
// MAGICLY — Community C37: لوحة إدارة الغرفة — للمضيف فقط
// تعديل الإعدادات + إضافة عضو بالكود + طرد/حظر + رفع الحظر
// ===========================================================================

import { useCallback, useEffect, useState } from "react";
import { Loader2, UserPlus, UserMinus, ShieldBan, ShieldCheck, Save } from "lucide-react";
import type { StudyRoomMode, StudyRoomState } from "@/lib/community/types";

const CATEGORIES = ["عام", "رياضة", "فيزياء", "كيمياء", "أحياء", "لغات", "عربي", "دراسات", "قرآن", "تقنية"];
const MODE_AR: Record<StudyRoomMode, string> = {
  silent: "🤫 صامتة — تركيز",
  questions: "❓ أسئلة سريعة",
  challenge: "🏆 تحدٍّ",
};

type BanRow = {
  user_id: string;
  banned_at: string;
  display_name: string;
  public_user_code: string | null;
  avatar_url: string | null;
};

export default function RoomHostPanel({
  room,
  members,
  onRoomUpdated,
}: {
  room: StudyRoomState["room"];
  members: StudyRoomState["members"];
  onRoomUpdated: () => void;
}) {
  const [name, setName] = useState(room.name);
  const [subject, setSubject] = useState(room.subject ?? "");
  const [category, setCategory] = useState(room.category);
  const [mode, setMode] = useState<StudyRoomMode>(room.mode);
  const [maxMembers, setMaxMembers] = useState(room.max_members);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [userCode, setUserCode] = useState("");
  const [adding, setAdding] = useState(false);
  const [kicking, setKicking] = useState<string | null>(null);
  const [bans, setBans] = useState<BanRow[]>([]);
  const [unbanning, setUnbanning] = useState<string | null>(null);

  const ERRORS: Record<string, string> = {
    host_only: "أنت مش مضيف الغرفة.",
    user_not_found: "مفيش طالب بالكود ده.",
    already_member: "هو عضو في الغرفة أصلًا.",
    banned: "ده محظور من الغرفة — شيل الحظر الأول.",
    room_full: "الغرفة كملت سعتها.",
    room_closed: "الغرفة مقفولة.",
    cant_kick_self: "مينفعش تطرد نفسك.",
    invalid_name: "الاسم من 1 لـ 60 حرف.",
  };

  const loadBans = useCallback(async () => {
    try {
      const res = await fetch(`/api/community/study-rooms/${room.room_id}/manage`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) setBans(data.bans || []);
    } catch {
      // تجاهل
    }
  }, [room.room_id]);

  useEffect(() => {
    void loadBans();
  }, [loadBans]);

  const doAction = async (body: Record<string, unknown>, okMsg?: string) => {
    setError(null);
    setSavedMsg(null);
    try {
      const res = await fetch(`/api/community/study-rooms/${room.room_id}/manage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(ERRORS[data?.code] || data?.error || "الحركة مرفوضة.");
        return false;
      }
      if (okMsg) setSavedMsg(okMsg);
      return true;
    } catch {
      setError("مشكلة شبكة — حاول تاني.");
      return false;
    }
  };

  const saveSettings = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await doAction(
      { action: "settings", settings: { name, subject, category, mode, maxMembers } },
      "اتحفظت التعديلات ✅",
    );
    if (ok) onRoomUpdated();
    setSaving(false);
  };

  const addMember = async () => {
    if (adding || !userCode.trim()) return;
    setAdding(true);
    const ok = await doAction({ action: "add-member", userCode: userCode.trim() }, "اتضاف العضو ✅");
    if (ok) {
      setUserCode("");
      onRoomUpdated();
    }
    setAdding(false);
  };

  const kick = async (userId: string) => {
    if (kicking) return;
    setKicking(userId);
    const ok = await doAction({ action: "kick", userId }, "اتطرد العضو وحتمنع من الرجوع");
    if (ok) {
      onRoomUpdated();
      void loadBans();
    }
    setKicking(null);
  };

  const unban = async (userId: string) => {
    if (unbanning) return;
    setUnbanning(userId);
    const ok = await doAction({ action: "unban", userId }, "اترفع الحظر");
    if (ok) void loadBans();
    setUnbanning(null);
  };

  const kickable = members.filter((m) => !m.is_host);

  return (
    <div className="space-y-4">
      {/* تعديل الإعدادات */}
      <section className="rounded-2xl border border-rule bg-paper-2 p-4">
        <h3 className="mb-3 text-sm font-bold text-ink">⚙️ تعديل الغرفة</h3>
        <div className="space-y-2.5">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
            maxLength={60}
            aria-label="اسم الغرفة"
          />
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="المادة (اختياري)"
            className="w-full rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-marker"
            maxLength={40}
            aria-label="المادة"
          />
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => (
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
                {MODE_AR[m]}
              </button>
            ))}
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
          </div>
          <button
            onClick={() => void saveSettings()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            حفظ التعديلات
          </button>
        </div>
      </section>

      {/* إضافة عضو بالكود */}
      <section className="rounded-2xl border border-rule bg-paper-2 p-4">
        <h3 className="mb-3 text-sm font-bold text-ink">➕ إضافة عضو بكوده</h3>
        <div className="flex gap-2">
          <input
            value={userCode}
            onChange={(e) => setUserCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === "Enter") void addMember();
            }}
            placeholder="MAG-XXX-XXXX"
            className="w-40 rounded-xl border border-rule bg-paper px-3 py-2 text-sm font-bold tracking-wider text-ink outline-none focus:border-marker"
            maxLength={14}
            aria-label="كود الطالب"
          />
          <button
            onClick={() => void addMember()}
            disabled={adding || !userCode.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-marker px-4 py-2 text-sm font-bold text-[var(--on-accent)] transition hover:opacity-90 disabled:opacity-50"
          >
            {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            إضافة
          </button>
        </div>
      </section>

      {savedMsg && <p className="text-xs font-bold text-emerald-600">{savedMsg}</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}

      {/* إدارة الأعضاء */}
      <section className="rounded-2xl border border-rule bg-paper-2 p-4">
        <h3 className="mb-3 text-sm font-bold text-ink">👥 الأعضاء ({members.length})</h3>
        <ul className="space-y-2">
          {kickable.length === 0 && <p className="text-xs text-ink-soft">مفيش أعضاء غيرك في الغرفة.</p>}
          {kickable.map((m) => (
            <li key={m.user_id} className="flex items-center gap-2 rounded-xl bg-paper px-3 py-2">
              {m.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.avatar_url} alt="" className="h-7 w-7 rounded-full object-cover" />
              ) : (
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-marker/10 text-xs font-bold text-marker">
                  {(m.display_name || "؟").slice(0, 1)}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink">{m.display_name || "طالب"}</span>
              <button
                onClick={() => void kick(m.user_id)}
                disabled={kicking === m.user_id}
                className="inline-flex items-center gap-1 rounded-lg border border-rule px-2.5 py-1 text-[11px] font-bold text-ink-soft transition hover:border-red-300 hover:text-red-600 disabled:opacity-50"
              >
                {kicking === m.user_id ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserMinus className="h-3 w-3" />}
                طرد وحظر
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* المحظورين */}
      <section className="rounded-2xl border border-rule bg-paper-2 p-4">
        <h3 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-ink">
          <ShieldBan className="h-4 w-4 text-red-500" /> المحظورين ({bans.length})
        </h3>
        {bans.length === 0 ? (
          <p className="text-xs text-ink-soft">مفيش حد محظور.</p>
        ) : (
          <ul className="space-y-2">
            {bans.map((b) => (
              <li key={b.user_id} className="flex items-center gap-2 rounded-xl bg-paper px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink">
                  {b.display_name}
                  {b.public_user_code ? <span className="ms-1 text-[10px] font-normal text-ink-soft">{b.public_user_code}</span> : null}
                </span>
                <button
                  onClick={() => void unban(b.user_id)}
                  disabled={unbanning === b.user_id}
                  className="inline-flex items-center gap-1 rounded-lg border border-rule px-2.5 py-1 text-[11px] font-bold text-ink-soft transition hover:border-emerald-300 hover:text-emerald-600 disabled:opacity-50"
                >
                  {unbanning === b.user_id ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3" />}
                  رفع الحظر
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
