"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageShell, DataNotice } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";

/**
 * 👥 نوادي الشطرنج — Phase 6 (Chess Universe).
 *
 * أي طالب يعمل نادي (باسم وإيموجي وجامعة اختيارية) ويعزم زمايله،
 * والنادي له ترتيب داخلي بـ Rating الأعضاء. القراءة عامة — الكتابة RPCs (db/129).
 */

type ClubRow = {
  id: string; name: string; emoji: string; university: string | null;
  college: string | null; owner_id: string; member_count: number;
  avg_rating: number; created_at: string;
};

type MyClubRow = {
  id: string; name: string; emoji: string; university: string | null;
  college: string | null; role: string; member_count: number;
};

type MemberRow = {
  user_id: string; display_name: string | null; handle: string | null;
  role: string; rating: number; wins: number; joined_at: string;
};

const CLUB_EMOJIS = ["♟️", "👑", "🔥", "⚡", "🏛️", "🦅", "🧠", "🚀"];

export default function ChessClubsPage() {
  const { supabase, session } = useAuthUser();
  const ready = session.status === "ready";

  const [clubs, setClubs] = useState<ClubRow[] | null>(null);
  const [mine, setMine] = useState<MyClubRow[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  // إنشاء نادي
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState(CLUB_EMOJIS[0]);
  const [university, setUniversity] = useState("");

  // تفاصيل نادي مفتوح
  const [openClub, setOpenClub] = useState<string | null>(null);
  const [members, setMembers] = useState<MemberRow[]>([]);

  const refresh = useCallback(async () => {
    if (!supabase || !ready) return;
    const [listRes, mineRes] = await Promise.all([
      supabase.rpc("chess_club_list"),
      supabase.rpc("chess_club_mine"),
    ]);
    if (listRes.error) setNote(listRes.error.message);
    setClubs(((listRes.data ?? []) as unknown) as ClubRow[]);
    setMine(((mineRes.data ?? []) as unknown) as MyClubRow[]);
  }, [supabase, ready]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh is shared with join/leave/create handlers; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void refresh(); }, [refresh]);

  const openMembers = useCallback(async (clubId: string) => {
    if (openClub === clubId) { setOpenClub(null); return; }
    setOpenClub(clubId);
    setMembers([]);
    const { data, error } = await supabase.rpc("chess_club_members", { p_club_id: clubId });
    if (error) setNote(error.message);
    setMembers(((data ?? []) as unknown) as MemberRow[]);
  }, [supabase, openClub]);

  const createClub = async () => {
    if (!supabase || !ready || !name.trim()) return;
    setBusy("create");
    const { error } = await supabase.rpc("chess_club_create", {
      p_name: name.trim(), p_emoji: emoji,
      p_university: university.trim() || null, p_college: null,
    });
    setBusy(null);
    if (error) { setNote(error.message); return; }
    setName(""); setUniversity("");
    await refresh();
  };

  const join = async (clubId: string) => {
    if (!supabase || !ready) return;
    setBusy(clubId);
    const { error } = await supabase.rpc("chess_club_join", { p_club_id: clubId });
    setBusy(null);
    if (error) { setNote(error.message); return; }
    await refresh();
  };

  const leave = async (clubId: string) => {
    if (!supabase || !ready) return;
    setBusy(clubId);
    const { error } = await supabase.rpc("chess_club_leave", { p_club_id: clubId });
    setBusy(null);
    if (error) { setNote(error.message); return; }
    await refresh();
  };

  const remove = async (clubId: string) => {
    if (!supabase || !ready) return;
    setBusy(clubId);
    const { error } = await supabase.rpc("chess_club_delete", { p_club_id: clubId });
    setBusy(null);
    if (error) { setNote(error.message); return; }
    await refresh();
  };

  const myIds = new Set(mine.map((m) => m.id));

  return (
    <PageShell
      eyebrow="Magic Chess · Chess Universe"
      title="👥 نوادي الشطرنج"
      lede="اعمل نادي جامعتك واعزم زمايلك — والنادي له ترتيب بـ Rating أعضائه."
      action={<Link className="btn btn-quiet text-sm" href="/games/chess/leaderboard">🏆 المتصدرون والمواسم</Link>}
    >
      {note && <DataNotice message={note} />}

      {/* نواديّ */}
      {mine.length > 0 && (
        <section className="sheet-card space-y-2 p-5">
          <h2 className="h3">نواديّ</h2>
          {mine.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded-xl border border-black/10 px-3 py-2">
              <span className="text-2xl">{c.emoji}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{c.name} {c.role === "owner" && <span className="text-xs text-marker">· أنت المالك</span>}</p>
                <p className="text-xs text-ink-soft">{c.university ?? "بدون جامعة"} · {c.member_count} عضو</p>
              </div>
              <button className="btn btn-quiet shrink-0 text-xs" onClick={() => void openMembers(c.id)}>
                {openClub === c.id ? "إخفاء" : "الأعضاء"}
              </button>
              {c.role === "owner"
                ? <button className="btn btn-quiet shrink-0 text-xs" disabled={busy === c.id} onClick={() => void remove(c.id)}>🗑️ حذف</button>
                : <button className="btn btn-quiet shrink-0 text-xs" disabled={busy === c.id} onClick={() => void leave(c.id)}>خروج</button>}
            </div>
          ))}
          {openClub && members.length > 0 && (
            <div className="space-y-1 rounded-xl bg-[var(--panel-tint)] p-3">
              {members.map((m, i) => (
                <p key={m.user_id} className="text-sm">
                  <span className="mono text-xs text-ink-soft">#{i + 1}</span>{" "}
                  <strong>{m.display_name ?? "لاعب"}</strong>{" "}
                  <span className="text-xs text-ink-soft">{m.role === "owner" ? "· المالك" : ""} · Rating {m.rating} · {m.wins} فوز</span>
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      {/* إنشاء نادي */}
      <section className="sheet-card space-y-3 p-5">
        <h2 className="h3">اعمل نادي جديد</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="input w-48 flex-1 text-sm"
            placeholder="اسم النادي (مثال: نادي صقور الجامعة)"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            className="input w-44 text-sm"
            placeholder="الجامعة (اختياري)"
            value={university}
            maxLength={60}
            onChange={(e) => setUniversity(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {CLUB_EMOJIS.map((e) => (
            <button
              key={e}
              className={`rounded-xl px-2.5 py-1 text-xl transition ${emoji === e ? "bg-marker/20 ring-1 ring-marker" : "hover:bg-[var(--panel-tint)]"}`}
              onClick={() => setEmoji(e)}
            >
              {e}
            </button>
          ))}
        </div>
        <button className="btn btn-marker w-fit text-sm" disabled={!ready || !name.trim() || busy === "create"} onClick={() => void createClub()}>
          🏛️ إنشاء النادي
        </button>
        {!ready && <p className="text-xs text-ink-soft">سجّل الدخول الأول عشان تعمل أو تنضم لنادي.</p>}
      </section>

      {/* كل النوادي */}
      <section className="sheet-card space-y-2 p-5">
        <h2 className="h3">كل النوادي</h2>
        {clubs === null ? (
          <p className="text-sm text-ink-soft">جاري التحميل…</p>
        ) : clubs.length === 0 ? (
          <p className="text-sm text-ink-soft">لسه مفيش نوادي — كن أول من يعمل واحد! 🏛️</p>
        ) : (
          clubs.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded-xl border border-black/10 px-3 py-2">
              <span className="text-2xl">{c.emoji}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{c.name}</p>
                <p className="text-xs text-ink-soft">
                  {c.university ?? "بدون جامعة"} · {c.member_count} عضو · متوسط Rating {c.avg_rating}
                </p>
              </div>
              <button className="btn btn-quiet shrink-0 text-xs" onClick={() => void openMembers(c.id)}>
                {openClub === c.id ? "إخفاء" : "الأعضاء"}
              </button>
              {myIds.has(c.id) ? (
                <span className="shrink-0 text-xs font-bold text-marker">✓ معاك</span>
              ) : (
                <button className="btn btn-marker shrink-0 text-xs" disabled={!ready || busy === c.id} onClick={() => void join(c.id)}>
                  انضم
                </button>
              )}
            </div>
          ))
        )}
        {openClub && members.length > 0 && !mine.some((m) => m.id === openClub) && (
          <div className="space-y-1 rounded-xl bg-[var(--panel-tint)] p-3">
            {members.map((m, i) => (
              <p key={m.user_id} className="text-sm">
                <span className="mono text-xs text-ink-soft">#{i + 1}</span>{" "}
                <strong>{m.display_name ?? "لاعب"}</strong>{" "}
                <span className="text-xs text-ink-soft">{m.role === "owner" ? "· المالك" : ""} · Rating {m.rating} · {m.wins} فوز</span>
              </p>
            ))}
          </div>
        )}
      </section>
    </PageShell>
  );
}
