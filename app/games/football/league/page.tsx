"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import PitchLive from "@/app/games/football/components/PitchLive";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  LEAGUE_WIN_COINS, LEAGUE_WIN_DAILY_CAP,
  fixturePerspective, resultLabel,
  type LeagueFixtureRow, type LeaguePlayResult, type LeagueStandingsRow,
} from "@/lib/games/football-league";

/**
 * 🏆 Magic League — الدوري الأونلاين (Phase 5).
 *
 * موسم غير متزامن: انضمام → السيرفر يعبّي النواقص بفرق AI ويولّد جدول الذهاب
 * (٩ جولات). «العب مباراة الدوري» بتحاكي أقدم مباراة مستنية لك على السيرفر
 * (db/142) وتحدّث الترتيب للطرفين — ومكافأة الفوز ١٥ كوين بسقف ٢/يوم (db/141).
 * النتيجة بتتعرض حية على الملعب بمكوّن PitchLive، والترتيب بجدول بث fb-table.
 */

/** شعار مصغر: حرفا اختصار النادي + لون ثابت مشتق من الاسم */
function crest(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const ab = (parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}` : name.slice(0, 2)).toUpperCase();
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return { ab, bg: `hsl(${h} 45% 26%)`, fg: `hsl(${h} 85% 74%)` };
}

export default function LeaguePage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<{ id: string; name: string; primary_color: string } | null>(null);
  const [standings, setStandings] = useState<LeagueStandingsRow[]>([]);
  const [fixtures, setFixtures] = useState<LeagueFixtureRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [lastResult, setLastResult] = useState<LeaguePlayResult | null>(null);
  const [liveDone, setLiveDone] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, b] = await Promise.all([
      supabase.from("football_clubs").select("id, name, primary_color").maybeSingle(),
      supabase.rpc("coin_balance"),
    ]);
    if (!b.error) setBalance((b.data as number) ?? 0);
    if (c.error || !c.data) {
      setClub(null);
      setStandings([]);
      setFixtures([]);
      setReady(true);
      return;
    }
    const myClub = c.data as { id: string; name: string; primary_color: string };
    setClub(myClub);
    const [s, f] = await Promise.all([
      supabase.rpc("football_league_standings"),
      supabase
        .from("football_fixtures")
        .select("*")
        .or(`home_club_id.eq.${myClub.id},away_club_id.eq.${myClub.id}`)
        .order("matchday", { ascending: true }),
    ]);
    if (!s.error) setStandings(((s.data as LeagueStandingsRow[]) ?? []).filter((r) => r.club_id));
    if (!f.error) setFixtures((f.data as LeagueFixtureRow[]) ?? []);
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with join/play refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(); }, [load]);

  const join = async () => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { error } = await supabase.rpc("football_league_join");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote("انضممت للدوري! 🏆 الجدول اتولد — بالتوفيق في الموسم.");
    setLiveDone(true);
    await load();
  };

  const play = async () => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLastResult(null); setLiveDone(false);
    const { data, error } = await supabase.rpc("football_league_play");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as LeaguePlayResult;
    setLastResult(r);
    setNoteKind("ok");
    setNote(
      r.result === "win"
        ? `فوز ${r.my_goals}-${r.opp_goals} على ${r.opponent} 🎉 — 🪙 +${r.coins}`
        : r.result === "draw"
          ? `تعادل ${r.my_goals}-${r.opp_goals} مع ${r.opponent}`
          : `خسارة ${r.my_goals}-${r.opp_goals} قدام ${r.opponent}`,
    );
    await load();
  };

  if (!ready) {
    return <FootballShell eyebrow="Magic Football" title="🏆 Magic League"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  }

  // محتاج نادي الأول
  if (!club) {
    return (
      <FootballShell eyebrow="Magic Football" title="🏆 Magic League" lede="الدوري محتاج نادي — اعمله الأول وسجّل تشكيلتك.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  const mine = standings.find((s) => s.club_id === club.id) ?? null;
  const upcoming = fixtures.filter((f) => !f.played).slice(0, 3);
  const recent = fixtures.filter((f) => f.played).slice(-5).reverse();
  const nameOf = (id: string) => standings.find((s) => s.club_id === id)?.club_name ?? "فريق AI";
  const seasonOver = upcoming.length === 0;
  const currentMatchday = upcoming[0]?.matchday ?? null;

  // مش منضم لسه
  if (!mine) {
    return (
      <FootballShell
        eyebrow="Magic Football — Online"
        title="🏆 Magic League"
        lede={`دوري موسمي بين ١٠ مديرين (نواقصها بـ AI) — فوز = 🪙 ${LEAGUE_WIN_COINS} بسقف ${LEAGUE_WIN_DAILY_CAP}/يوم. غير متزامن: تلعب أول ما تدخل.`}
        action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
      >
        {note && (
          <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
            {note}
          </p>
        )}
        <section className="fb-card flex flex-col items-center gap-3 p-8 text-center">
          <p className="text-5xl">🏆⚽</p>
          <h2 className="text-lg font-black">انضم لموسم الدوري الحالي</h2>
          <p className="fb-muted max-w-md text-sm">
            السيرفر هيدوّر على دوري فيه مكان، أو يفتحلك واحد جديد — ويولّد جدول
            الذهاب (٩ جولات) ضد المديرين الحقيقيين ويكمّل الباقي بفرق AI بقوة قريبة من ناديك.
          </p>
          <button onClick={join} disabled={busy} className="fb-btn fb-btn-gold fb-pulse mx-auto">
            {busy ? "…" : "🏆 انضم للدوري"}
          </button>
        </section>
      </FootballShell>
    );
  }

  return (
    <FootballShell
      eyebrow="Magic Football — Online"
      title="🏆 Magic League"
      lede="موسم الدوري — العب أول ما تدخل، والباقي بيتحل غير متزامن."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (noteKind === "err" || liveDone) && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* شريط الموسم — سجل ناديك + الجولة الحالية + زر اللعب */}
      <section className="fb-card flex flex-wrap items-center gap-3 p-4">
        <span className="fb-pill" style={{ background: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" }}>
          🏅 المركز {mine.rank}
        </span>
        {currentMatchday != null && <span className="fb-clock text-[11px]">الجولة {currentMatchday}</span>}
        <span className="fb-muted text-xs">
          سجلك: {mine.played} لعب · {mine.won}ف {mine.drawn}ت {mine.lost}خ · له {mine.goals_for} عليه {mine.goals_against} · 🪙 {balance?.toLocaleString("en") ?? "—"}
        </span>
        <button
          onClick={play}
          disabled={busy || seasonOver}
          className="fb-btn fb-btn-gold fb-pulse ms-auto text-sm"
          title={seasonOver ? "خلصت مباريات موسمك" : `🪙 +${LEAGUE_WIN_COINS} على الفوز (سقف ${LEAGUE_WIN_DAILY_CAP}/يوم)`}
        >
          {busy ? "…جاري اللعب" : seasonOver ? "🏁 خلصت موسمك" : "⚽ العب مباراة الدوري"}
        </button>
      </section>

      {/* العرض الحي لآخر مباراة — PitchLive بدل القائمة النصية */}
      {lastResult && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="fb-clock text-[11px]">الجولة {lastResult.matchday}</span>
            {liveDone && (
              <>
                <span className="fb-pill" style={{
                  background: lastResult.result === "win" ? "rgba(245,197,24,0.18)" : lastResult.result === "loss" ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.08)",
                  color: lastResult.result === "win" ? "var(--fb-gold)" : lastResult.result === "loss" ? "#fecaca" : "var(--fb-muted)",
                }}>
                  {resultLabel(lastResult.result)}
                </span>
                {lastResult.coins > 0 && (
                  <span className="fb-pill" style={{ background: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" }}>🪙 +{lastResult.coins}</span>
                )}
                <span className="fb-muted ms-auto text-[11px]">قوتك {lastResult.team_rating} · الخصم {lastResult.opp_rating}</span>
              </>
            )}
          </div>
          <PitchLive
            key={lastResult.fixture_id}
            events={lastResult.events}
            myGoals={lastResult.my_goals}
            oppGoals={lastResult.opp_goals}
            myName={club.name}
            oppName={lastResult.opponent}
            myColor={club.primary_color}
            onDone={() => setLiveDone(true)}
          />
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* جدول الترتيب — جدول بث */}
        <section className="fb-card space-y-3 p-4">
          <h3 className="text-base font-black">🏆 جدول الترتيب</h3>
          <div className="overflow-x-auto">
            <table className="fb-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>النادي</th>
                  {["لعب", "ف", "ت", "خ", "له", "عليه", "+/-", "نقاط"].map((h) => (
                    <th key={h} style={{ textAlign: "center" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => {
                  const me = s.club_id === club.id;
                  const cr = crest(s.club_name);
                  return (
                    <tr key={s.club_id} data-me={me ? "true" : undefined} style={me ? { fontWeight: 900 } : undefined}>
                      <td>
                        <span className="inline-flex items-center font-black" style={{ color: s.rank <= 2 ? "var(--fb-gold)" : undefined }}>
                          {s.rank}
                        </span>
                      </td>
                      <td>
                        <span className="flex items-center gap-2">
                          <span
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[9px] font-black"
                            style={{ background: cr.bg, color: cr.fg, border: me ? "1px solid var(--fb-gold)" : "1px solid rgba(255,255,255,0.15)" }}
                          >
                            {cr.ab}
                          </span>
                          <span className="truncate">{s.club_name}{s.is_ai && <span className="text-[10px] opacity-60"> 🤖</span>}</span>
                        </span>
                      </td>
                      <td className="text-center">{s.played}</td>
                      <td className="text-center">{s.won}</td>
                      <td className="text-center">{s.drawn}</td>
                      <td className="text-center">{s.lost}</td>
                      <td className="text-center">{s.goals_for}</td>
                      <td className="text-center">{s.goals_against}</td>
                      <td className="text-center" style={{ color: s.goals_diff > 0 ? "#4ade80" : s.goals_diff < 0 ? "#f87171" : undefined }}>
                        {s.goals_diff > 0 ? `+${s.goals_diff}` : s.goals_diff}
                      </td>
                      <td className="text-center font-black">{s.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="space-y-4">
          {/* المباريات القادمة */}
          <section className="fb-card space-y-2 p-4">
            <h3 className="text-base font-black">📅 المباريات القادمة</h3>
            {upcoming.length === 0 ? (
              <p className="fb-muted text-xs">مفيش مباريات مستنية — موسمك خلص 🏁</p>
            ) : (
              upcoming.map((f) => (
                <div key={f.id} className="fb-card fb-card-hover flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>ج{f.matchday}</span>
                  <span className="font-bold">
                    {f.home_club_id === club.id ? `${club.name} × ${nameOf(f.away_club_id)}` : `${nameOf(f.home_club_id)} × ${club.name}`}
                  </span>
                  <span className="fb-pill ms-auto" style={{
                    background: f.home_club_id === club.id ? "rgba(34,197,94,0.14)" : "rgba(255,255,255,0.08)",
                    color: f.home_club_id === club.id ? "#86efac" : "var(--fb-muted)",
                  }}>
                    {f.home_club_id === club.id ? "أرضك" : "بره"}
                  </span>
                </div>
              ))
            )}
          </section>

          {/* آخر النتائج */}
          <section className="fb-card space-y-2 p-4">
            <h3 className="text-base font-black">📜 آخر النتائج</h3>
            {recent.length === 0 ? (
              <p className="fb-muted text-xs">لسه لعبتش — العب مباراة الدوري الأول.</p>
            ) : (
              recent.map((f) => {
                const p = fixturePerspective(f, club.id);
                if (!p) return null;
                return (
                  <div key={f.id} className="fb-card fb-card-hover flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                    <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>ج{f.matchday}</span>
                    <span>{nameOf(f.home_club_id === club.id ? f.away_club_id : f.home_club_id)}</span>
                    <span className="fb-score ms-auto text-base text-white">{p.my_goals} - {p.opp_goals}</span>
                    <span className="fb-pill" style={{
                      background: p.result === "win" ? "rgba(245,197,24,0.18)" : p.result === "loss" ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.08)",
                      color: p.result === "win" ? "var(--fb-gold)" : p.result === "loss" ? "#fecaca" : "var(--fb-muted)",
                    }}>
                      {resultLabel(p.result)}
                    </span>
                  </div>
                );
              })
            )}
          </section>
        </div>
      </div>

      <p className="fb-muted text-xs">
        المكافأة الوحيدة فوز المباراة: 🪙 {LEAGUE_WIN_COINS} بسقف {LEAGUE_WIN_DAILY_CAP}/يوم (نفس عقد db/141) —
        والترتيب بيتحدّث للطرفين على السيرفر. مباريات AI×AI بتتحل مع جولة كل مدير.
      </p>
    </FootballShell>
  );
}
