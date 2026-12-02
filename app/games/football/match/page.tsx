"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import PitchLive from "@/app/games/football/components/PitchLive";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  TACTIC_OPTIONS,
  type FootballClubRow,
  type FootballMatchRow,
  type MatchResultRow,
} from "@/lib/games/football";
import {
  QUICK_MATCH_DAILY_CAP,
  type QuickMatchResultRow,
} from "@/lib/games/football-quick";

/**
 * ⚔️ Match Center (Phase 4 — Match Engine).
 *
 * التكتيك (mentality/pressing/tempo) بيتحفظ على النادي عبر football_tactics_set
 * (db/140)، والمباراة بتتلعب عبر football_match_play — محاكاة ٩٠ دقيقة بأحداث
 * حية على السيرفر، ومكافأة الفوز بتترصص من award_coins (سقف ٢ فوز/يوم).
 * النتيجة بتتعرض حية على الملعب بمكوّن PitchLive المتحرك.
 *
 * ⚡ الماتش السريع (db/154): زر إضافي بجانب الماتش العادي — خصم AI مولّد
 * (اسم/إيموجي/لون) عبر football_quick_play بنفس المحرك والجوايز (كوينز + جنيه)،
 * بسقف ٦ ماتشات/يوم. نفس عرض PitchLive — الخصم من الريسبونس.
 */

const TACTIC_GROUPS = [
  { key: "mentality", label: "العقلية", emoji: "🧠" },
  { key: "pressing", label: "الضغط", emoji: "🔥" },
  { key: "tempo", label: "الإيقاع", emoji: "⏱️" },
] as const;

type TacticKey = (typeof TACTIC_GROUPS)[number]["key"];

export default function MatchPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [history, setHistory] = useState<FootballMatchRow[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [last, setLast] = useState<MatchResultRow | null>(null);
  const [liveDone, setLiveDone] = useState(false);
  // ⚡ الماتش السريع (db/154): نتيجة football_quick_play الكاملة —
  //    الخصم المولّد (إيموجي/لون) + الجنيه + عدّاد السقف.
  const [quick, setQuick] = useState<QuickMatchResultRow | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, m] = await Promise.all([
      supabase.from("football_clubs").select("*").maybeSingle(),
      supabase.from("football_matches").select("*").order("created_at", { ascending: false }).limit(10),
    ]);
    if (!c.error) setClub((c.data as FootballClubRow) ?? null);
    if (!m.error) setHistory((m.data as FootballMatchRow[]) ?? []);
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with play-match refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(); }, [load]);

  const setTactic = async (key: TacticKey, value: string) => {
    if (!supabase || !club) return;
    setNote("");
    const body = {
      mentality: key === "mentality" ? value : club.mentality ?? "balanced",
      pressing: key === "pressing" ? value : club.pressing ?? "medium",
      tempo: key === "tempo" ? value : club.tempo ?? "medium",
    };
    const { error } = await supabase.rpc("football_tactics_set", {
      p_mentality: body.mentality,
      p_pressing: body.pressing,
      p_tempo: body.tempo,
    });
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setClub({ ...club, ...body });
  };

  const play = async () => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLast(null); setLiveDone(false);
    const { data, error } = await supabase.rpc("football_match_play");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as MatchResultRow;
    setLast(r);
    setQuick(null);
    await load();
  };

  // ⚡ ماتش سريع ضد خصم AI مولّد — نفس عرض PitchLive على نتيجة football_quick_play
  const playQuick = async () => {
    if (!supabase) return;
    setQuickBusy(true); setNote(""); setLast(null); setQuick(null); setLiveDone(false);
    const { data, error } = await supabase.rpc("football_quick_play");
    setQuickBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as QuickMatchResultRow;
    setLast(r);
    setQuick(r);
    await load();
  };

  if (!ready) return <FootballShell eyebrow="Magic Football" title="⚔️ المباريات"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  if (!club) {
    return (
      <FootballShell eyebrow="Magic Football" title="⚔️ المباريات" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  const label = (group: TacticKey, id: string) =>
    TACTIC_OPTIONS[group].find((o) => o.id === id)?.label ?? id;

  return (
    <FootballShell
      eyebrow="Magic Football — Match Engine"
      title="⚔️ مركز المباريات"
      lede="ظبط تكتيكك، انزل الملعب، وعيش الماتش دقيقة بدقيقة."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && liveDone && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* التكتيك — لوحة تحكم المدرب */}
      <section className="fb-card p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-base font-black">🎛️ لوحة التكتيك</h3>
          <span className="fb-muted text-xs">بيتأثر على الماتش الجاي فورًا</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {TACTIC_GROUPS.map((g) => (
            <div key={g.key} className="space-y-2">
              <p className="text-xs font-extrabold fb-muted">{g.emoji} {g.label}</p>
              <div className="flex gap-1.5">
                {TACTIC_OPTIONS[g.key].map((o) => {
                  const current = club[g.key] ?? (g.key === "pressing" || g.key === "tempo" ? "medium" : "balanced");
                  return (
                    <button key={o.id} onClick={() => setTactic(g.key, o.id)}
                      className="fb-chip" data-active={(club[g.key] ?? (g.key === "pressing" || g.key === "tempo" ? "medium" : "balanced")) === o.id}>
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* انزال المباراة */}
      {!last && (
        <section className="fb-card flex flex-col items-center gap-3 p-8 text-center">
          <span className="text-5xl">{busy || quickBusy ? "⏳" : "🏟️"}</span>
          <p className="font-extrabold text-lg">{busy ? "الفريق نازل الملعب…" : quickBusy ? "بيتجهّز الخصم…" : "جاهز تنزل الملعب؟"}</p>
          <p className="fb-muted text-sm max-w-md">
            التكتيك وقوة لاعبيك بتحدد النتيجة — مكافأة الفوز 🪙 15 (سقف فوزين في اليوم)
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button onClick={play} disabled={busy || quickBusy} className="fb-btn fb-btn-gold text-base fb-pulse disabled:opacity-50">
              {busy ? "⚽ الماتش بيلعب…" : "⚽ انزل الملعب"}
            </button>
            {/* ⚡ ماتش سريع (db/154): خصم AI مولّد — من غير موسم ولا دوري ولا صديق */}
            <button onClick={playQuick} disabled={busy || quickBusy} className="fb-btn fb-btn-gold text-base fb-pulse disabled:opacity-50">
              {quickBusy ? "⚡ بيتجهّز الخصم…" : `⚡ ماتش سريع (${QUICK_MATCH_DAILY_CAP}/يوم)`}
            </button>
          </div>
          <p className="fb-muted text-xs">
            ⚡ الماتش السريع: خصم AI بقوة قريبة منك — تذاكر الملعب 🎟️ + جايزة فوز 💵 (سقف {QUICK_MATCH_DAILY_CAP} ماتشات في اليوم)
          </p>
        </section>
      )}

      {/* العرض الحي */}
      {last && (
        <PitchLive
          key={last.match_id}
          events={last.events}
          myGoals={last.my_goals}
          oppGoals={last.opp_goals}
          myName={club.name}
          oppName={last.opponent}
          myColor={club.primary_color}
          onDone={() => {
            setLiveDone(true);
            // ⚡ الماتش السريع: الكوينز + الجنيه (تذاكر + جايزة فوز) — من الريسبونس
            if (quick) {
              const parts: string[] = [];
              if (quick.coins > 0) parts.push(`+${quick.coins} 🪙`);
              if (quick.cash > 0) parts.push(`+${quick.cash.toLocaleString("ar-EG")} ج`);
              if (parts.length > 0) { setNoteKind("ok"); setNote(`ماتش سريع ⚡ ${parts.join(" · ")}`); }
              return;
            }
            if (last.coins > 0) { setNoteKind("ok"); setNote(`فوز! 🏆 +${last.coins} 🪙`); }
          }}
        />
      )}

      {/* بعد الماتش: زر إعادة */}
      {last && liveDone && (
        <section className="flex flex-wrap items-center justify-center gap-3">
          <span className="fb-muted text-xs">قوتك {last.team_rating} · قوة الخصم {last.opp_rating}</span>
          {/* ⚡ ملخص الماتش السريع: الخصم المولّد + الجنيه + المتبقي من السقف */}
          {quick && (
            <span className="fb-muted text-xs">
              · ⚡ ضد {quick.opp_emoji} <span style={{ color: quick.opp_color }}>{last.opponent}</span>
              {quick.cash > 0 && <> · 💵 +{quick.cash.toLocaleString("ar-EG")} ج</>}
              {" "}· فاضل {quick.quick_remaining}/{QUICK_MATCH_DAILY_CAP} النهاردة
            </span>
          )}
          <button onClick={play} className="fb-btn fb-btn-gold text-sm">🔁 ماتش جديد</button>
          <button onClick={playQuick} className="fb-btn fb-btn-gold text-sm">⚡ ماتش سريع</button>
        </section>
      )}

      {/* آخر ١٠ مباريات */}
      {history.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-extrabold fb-muted">📋 آخر المباريات</h2>
          <div className="space-y-2">
            {history.map((m) => (
              <div key={m.id} className="fb-card fb-card-hover flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                <span className="fb-pill" style={{
                  background: m.result === "win" ? "rgba(245,197,24,0.18)" : m.result === "loss" ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.08)",
                  color: m.result === "win" ? "var(--fb-gold)" : m.result === "loss" ? "#fecaca" : "var(--fb-muted)",
                }}>
                  {m.result === "win" ? "فوز" : m.result === "loss" ? "خسارة" : "تعادل"}
                </span>
                <span className="fb-score text-base text-white">{m.my_goals} – {m.opp_goals}</span>
                <span className="fb-muted">ضد {m.opponent}</span>
                <span className="ms-auto text-[11px] fb-muted">
                  {label("mentality", m.tactics?.mentality ?? "balanced")} · {label("pressing", m.tactics?.pressing ?? "medium")} · {label("tempo", m.tactics?.tempo ?? "medium")}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </FootballShell>
  );
}
