"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import type { FootballClubRow } from "@/lib/games/football";
import {
  FRIENDLY_GOALS_MAX,
  FRIENDLY_MAX_OPEN,
  MANAGER_PERKS,
  friendlyLogResult,
  friendlyOutcomeText,
  managerLevelProgress,
  type FriendlyAnswerResult,
  type FriendlyFriend,
  type FriendlyLogRow,
  type FriendlyOpenRow,
  type TrophyRow,
} from "@/lib/games/football-manager";

/** outcome الودية — نفس اتحاد football_friendly_answer */
type FriendlyOutcome = FriendlyAnswerResult["outcome"];

/**
 * 🎽 Manager Profile (ملف المدير):
 *   - بطاقة هوية (النادي بألوانه + لقب المدير) ومستوى المدير المشتق من
 *     manager_xp — المنحنى موثق في lib/games/football-manager.ts
 *     (level = 1 + floor(sqrt(xp / 40))) — والمزايا عرضية للعرض فقط.
 *   - خزانة الكؤوس: قراءة فقط من football_trophies (db/146b) — بيتكتب فيه
 *     من محرك المواسم والمكوس، مش من هنا.
 *   - الوديات: التحدي والإجابة كلها عبر RPCs security definer (db/149) —
 *     القراءة لسجل الودية عبر RLS (الطرفان بس) والتقائم عبر RPCs.
 */

/** صف النادي + خبرة المدير (manager_xp من db/146) */
type ManagerClubRow = FootballClubRow & { manager_xp: number };

const GOALS_CHOICES = Array.from({ length: FRIENDLY_GOALS_MAX + 1 }, (_, i) => i);

export default function ManagerPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<ManagerClubRow | null>(null);
  const [trophies, setTrophies] = useState<TrophyRow[]>([]);
  const [log, setLog] = useState<FriendlyLogRow[]>([]);
  const [friends, setFriends] = useState<FriendlyFriend[]>([]);
  const [openRows, setOpenRows] = useState<FriendlyOpenRow[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [picker, setPicker] = useState<FriendlyFriend | null>(null);
  const [myGoals, setMyGoals] = useState(2);
  const [answerGoals, setAnswerGoals] = useState<Record<string, number>>({});

  const myId = session.status === "ready" ? session.user.id : null;

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const uid = session.user.id;
    const [c, t, l, f, o] = await Promise.all([
      supabase.from("football_clubs").select("*").maybeSingle(),
      supabase.from("football_trophies").select("*").order("created_at", { ascending: false }),
      supabase.from("football_friendlies").select("*")
        .or(`challenger_id.eq.${uid},challenged_id.eq.${uid}`)
        .order("created_at", { ascending: false }).limit(10),
      supabase.rpc("list_community_friends"),
      supabase.rpc("football_friendly_open"),
    ]);
    if (!c.error) setClub((c.data as ManagerClubRow) ?? null);
    if (!t.error) setTrophies((t.data as TrophyRow[]) ?? []);
    if (!l.error) setLog((l.data as FriendlyLogRow[]) ?? []);
    if (!f.error) setFriends((f.data as FriendlyFriend[]) ?? []);
    if (!o.error) setOpenRows((o.data as FriendlyOpenRow[]) ?? []);
    setReady(true);
  }, [supabase, session.status, myId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with challenge/accept refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(); }, [load]);

  const challenge = async (friend: FriendlyFriend) => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { error } = await supabase.rpc("football_friendly_create", {
      p_challenged: friend.friend_id,
      p_goals: myGoals,
    });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`تحديت ${friend.display_name ?? "صاحبك"} — نتيجتك ${myGoals} اتسجلت، مستنين ردّه ⚽`);
    setPicker(null);
    await load();
  };

  const answer = async (friendlyId: string) => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_friendly_answer", {
      p_friendly_id: friendlyId,
      p_goals: answerGoals[friendlyId] ?? 0,
    });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    const r = (Array.isArray(data) ? data[0] : data) as { you_won: boolean; outcome: string; xp_gain: number };
    setNote(`${friendlyOutcomeText(r.outcome as FriendlyOutcome, r.you_won)} · +${r.xp_gain} XP مدير`);
    await load();
  };

  if (!ready) return <FootballShell eyebrow="Magic Football" title="🎽 ملف المدير"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  if (!club) {
    return (
      <FootballShell eyebrow="Magic Football" title="🎽 ملف المدير" lede="محتاج نادي الأول — الملف بيتبنى على ناديك.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  const xp = club.manager_xp ?? 0;
  const prog = managerLevelProgress(xp);

  return (
    <FootballShell
      eyebrow="Magic Football — Manager"
      title="🎽 ملف المدير"
      lede="مستواك وخزانة كواوسك وسجل ودياتك — كل ماتش بيضيف خبرة لمسيرتك."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>{note}</p>
      )}

      {/* بطاقة الهوية + المستوى */}
      <section className="fb-card p-5 space-y-4">
        <div className="flex items-center gap-4 flex-wrap">
          <span
            className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-xl font-black text-white"
            style={{ background: `linear-gradient(135deg, ${club.primary_color}, ${club.secondary_color})` }}
          >
            {club.short_name}
          </span>
          <div className="min-w-0">
            <p className="text-lg font-black leading-tight">{club.name}</p>
            <p className="fb-muted text-xs">{club.motto || club.stadium_name}</p>
          </div>
          <div className="ms-auto text-end">
            <p className="fb-gold text-2xl font-black leading-none">مستوى {prog.level}</p>
            <p className="fb-muted text-xs mt-1">🏅 {prog.title}</p>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-[11px] fb-muted">
            <span>خبرة المدير: {xp} XP</span>
            <span>الجاي: {prog.intoLevel}/{prog.needed}</span>
          </div>
          <div className="fb-meter"><div style={{ width: `${prog.pct}%` }} /></div>
        </div>

        {/* المزايا — عرضية للعرض فقط */}
        <div className="grid gap-1.5 sm:grid-cols-2">
          {MANAGER_PERKS.map((p) => {
            const unlocked = prog.level >= p.level;
            return (
              <div key={p.level}
                className={`flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs ${unlocked ? "bg-white/8" : "opacity-40"}`}>
                <span>{unlocked ? p.emoji : "🔒"}</span>
                <span className="font-extrabold">{p.label}</span>
                <span className="ms-auto fb-muted">مستوى {p.level}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* الوديات — التحديات الواصلة */}
      <section className="fb-card p-5 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-base font-black">🤝 وديات مستنيانا</h3>
          <span className="fb-muted text-xs">قوة الخصم + نتيجته بتتحول لفارق — الأعلى كسبان</span>
        </div>
        {openRows.length === 0 ? (
          <p className="fb-muted text-sm">مفيش تحديات واصلة دلوقتي — ابعت أنت واحد.</p>
        ) : (
          openRows.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white/8 px-3 py-2.5 text-sm">
              <span className="fb-pill" style={{ background: `${o.challenger_color ?? "#7c3aed"}33`, color: o.challenger_color ?? "#fff" }}>
                {o.challenger_club ?? "نادي"}
              </span>
              <span className="font-extrabold">{o.challenger_name ?? "صاحبك"}</span>
              <span className="fb-muted">سجّل {o.challenger_goals} · قوته {o.challenger_rating}</span>
              <div className="ms-auto flex items-center gap-1.5">
                <select
                  value={answerGoals[o.id] ?? 0}
                  onChange={(e) => setAnswerGoals({ ...answerGoals, [o.id]: Number(e.target.value) })}
                  className="fb-input px-2 py-1 text-xs"
                  aria-label={`نتيجتك ضد ${o.challenger_name ?? "الخصم"}`}
                >
                  {GOALS_CHOICES.map((n) => <option key={n} value={n}>{n} أهداف</option>)}
                </select>
                <button onClick={() => answer(o.id)} disabled={busy} className="fb-btn fb-btn-gold px-3 py-1 text-xs disabled:opacity-50">
                  ردّ واحسم
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {/* تحدَّ صديق */}
      <section className="fb-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-black">⚡ تحدَّ صديق</h3>
          <span className="fb-muted text-xs">سقف {FRIENDLY_MAX_OPEN} وديات مفتوحة صادرة</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="fb-muted text-xs">نتيجتك (٠-{FRIENDLY_GOALS_MAX}):</span>
          {GOALS_CHOICES.map((n) => (
            <button key={n} onClick={() => setMyGoals(n)} className="fb-chip" data-active={myGoals === n}>{n}</button>
          ))}
        </div>
        {friends.length === 0 ? (
          <p className="fb-muted text-sm">معكش أصدقاء على المنصة بعد — ضيف أصحابك من صفحة المجتمع.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {friends.map((fr) => (
              <button key={fr.friend_id} onClick={() => setPicker(picker?.friend_id === fr.friend_id ? null : fr)}
                className="fb-chip" data-active={picker?.friend_id === fr.friend_id}>
                {fr.display_name ?? fr.public_user_code ?? "صاحب"}
              </button>
            ))}
          </div>
        )}
        {picker && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white/8 px-4 py-3">
            <span className="text-sm font-extrabold">تتحدي {picker.display_name} بنتيجة {myGoals}؟</span>
            <button onClick={() => challenge(picker)} disabled={busy} className="fb-btn fb-btn-gold px-4 py-1.5 text-sm disabled:opacity-50">
              ⚽ ابعت التحدي
            </button>
          </div>
        )}
      </section>

      {/* خزانة الكؤوس — قراءة فقط من football_trophies */}
      <section className="fb-card p-5 space-y-3">
        <h3 className="text-base font-black">🏆 خزانة الكؤوس</h3>
        {trophies.length === 0 ? (
          <p className="fb-muted text-sm">الخزانة فاضية لسه — الدوري والكأس بيسلموك أول كأس أول ما تكسبهم. كمّل موسم! 💪</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {trophies.map((t) => (
              <div key={t.id} className="flex items-center gap-3 rounded-xl bg-white/8 px-4 py-2.5">
                <span className="text-2xl">{t.kind === "cup" ? "🏆" : t.kind === "league" ? "🥇" : "🎖️"}</span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold">{t.label}</p>
                  {t.season != null && <p className="fb-muted text-[11px]">موسم {t.season}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* سجل الودية — آخر ١٠ */}
      {log.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-extrabold fb-muted">📋 آخر الوديات</h2>
          <div className="space-y-2">
            {log.map((m) => {
              const res = friendlyLogResult(m, myId);
              return (
                <div key={m.id} className="fb-card fb-card-hover flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                  <span className="fb-pill" style={{
                    background: res === "win" ? "rgba(245,197,24,0.18)" : res === "loss" ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.08)",
                    color: res === "win" ? "var(--fb-gold)" : res === "loss" ? "#fecaca" : "var(--fb-muted)",
                  }}>
                    {res === "win" ? "فوز" : res === "loss" ? "خسارة" : "تعادل"}
                  </span>
                  <span className="fb-score text-base text-white">{m.challenger_goals} – {m.challenged_goals ?? "؟"}</span>
                  <span className="fb-muted">
                    {m.challenger_id === myId ? "أنت المتحدّي" : "أنت المجيب"} · قوة {m.challenger_rating} ضد {m.challenged_rating ?? "؟"}
                  </span>
                  <span className="ms-auto text-[11px] fb-muted">
                    {m.status === "done" ? friendlyOutcomeText((m.winner_id === myId ? "answered_win" : "challenger_win") as FriendlyOutcome, m.winner_id === myId) : "مستني رد"}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </FootballShell>
  );
}
