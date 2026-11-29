"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  LEAGUE_WIN_COINS, LEAGUE_WIN_DAILY_CAP,
  fixturePerspective, resultLabel,
  type LeagueFixtureRow, type LeaguePlayResult, type LeagueStandingsRow,
} from "@/lib/games/football-league";
import type { MatchEvent } from "@/lib/games/football";

/**
 * 🏆 Magic League — الدوري الأونلاين (Phase 5).
 *
 * موسم غير متزامن: انضمام → السيرفر يعبّي النواقص بفرق AI ويولّد جدول الذهاب
 * (٩ جولات). «العب مباراة الدوري» بتحاكي أقدم مباراة مستنية لك على السيرفر
 * (db/142) وتحدّث الترتيب للطرفين — ومكافأة الفوز ١٥ كوين بسقف ٢/يوم (db/141).
 */

export default function LeaguePage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<{ id: string; name: string } | null>(null);
  const [standings, setStandings] = useState<LeagueStandingsRow[]>([]);
  const [fixtures, setFixtures] = useState<LeagueFixtureRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [lastResult, setLastResult] = useState<LeaguePlayResult | null>(null);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, b] = await Promise.all([
      supabase.from("football_clubs").select("id, name").maybeSingle(),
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
    const myClub = c.data as { id: string; name: string };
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

  useEffect(() => { void load(); }, [load]);

  const join = async () => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { error } = await supabase.rpc("football_league_join");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote("انضممت للدوري! 🏆 الجدول اتولد — بالتوفيق في الموسم.");
    await load();
  };

  const play = async () => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLastResult(null);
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
    return <PageShell eyebrow="Magic Football" title="🏆 Magic League"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  }

  // محتاج نادي الأول
  if (!club) {
    return (
      <PageShell eyebrow="Magic Football" title="🏆 Magic League" lede="الدوري محتاج نادي — اعمله الأول وسجّل تشكيلتك.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  const mine = standings.find((s) => s.club_id === club.id) ?? null;
  const upcoming = fixtures.filter((f) => !f.played).slice(0, 3);
  const recent = fixtures.filter((f) => f.played).slice(-5).reverse();
  const nameOf = (id: string) => standings.find((s) => s.club_id === id)?.club_name ?? "فريق AI";
  const seasonOver = upcoming.length === 0;

  // مش منضم لسه
  if (!mine) {
    return (
      <PageShell
        eyebrow="Magic Football — Online"
        title="🏆 Magic League"
        lede={`دوري موسمي بين ١٠ مديرين (نواقصها بـ AI) — فوز = 🪙 ${LEAGUE_WIN_COINS} بسقف ${LEAGUE_WIN_DAILY_CAP}/يوم. غير متزامن: تلعب أول ما تدخل.`}
        action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
      >
        {note && (
          <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
            {note}
          </p>
        )}
        <section className="sheet-card space-y-3 p-6 text-center">
          <p className="text-3xl">🏆⚽</p>
          <h2 className="h4">انضم لموسم الدوري الحالي</h2>
          <p className="text-sm text-ink-soft">
            السيرفر هيدوّر على دوري فيه مكان، أو يفتحلك واحد جديد — ويولّد جدول
            الذهاب (٩ جولات) ضد المديرين الحقيقيين ويكمّل الباقي بفرق AI بقوة قريبة من ناديك.
          </p>
          <button onClick={join} disabled={busy} className="btn btn-marker mx-auto">
            {busy ? "…" : "🏆 انضم للدوري"}
          </button>
        </section>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="Magic Football — Online"
      title="🏆 Magic League"
      lede="موسم الدوري — العب أول ما تدخل، والباقي بيتحل غير متزامن."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      {/* شريط الموسم — سجل ناديك + رصيدك + زر اللعب */}
      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <span className="tag text-sm">🏅 المركز {mine.rank}</span>
        <span className="text-xs text-ink-soft">
          سجلك: {mine.played} لعب · {mine.won}ف {mine.drawn}ت {mine.lost}خ · له {mine.goals_for} عليه {mine.goals_against} · 🪙 {balance?.toLocaleString("en") ?? "—"}
        </span>
        <button
          onClick={play}
          disabled={busy || seasonOver}
          className="btn btn-marker ms-auto text-sm"
          title={seasonOver ? "خلصت مباريات موسمك" : `🪙 +${LEAGUE_WIN_COINS} على الفوز (سقف ${LEAGUE_WIN_DAILY_CAP}/يوم)`}
        >
          {busy ? "…جاري اللعب" : seasonOver ? "🏁 خلصت موسمك" : "⚽ العب مباراة الدوري"}
        </button>
      </section>

      {/* نتيجة آخر مباراة — الأحداث بتوقيتها */}
      {lastResult && (
        <section className="sheet-card space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="h4">📋 الجولة {lastResult.matchday}</h3>
            <span className="tag text-sm">{resultLabel(lastResult.result)}</span>
            <span className="ms-auto text-xs text-ink-soft">
              قوتك {lastResult.team_rating} · الخصم {lastResult.opp_rating}
              {lastResult.coins > 0 && <> · 🪙 +{lastResult.coins}</>}
            </span>
          </div>
          <p className="text-sm font-extrabold text-ink">
            {nameOf(club.id)} {lastResult.my_goals} — {lastResult.opp_goals} {lastResult.opponent}
          </p>
          <ol className="space-y-1">
            {lastResult.events.map((e: MatchEvent, i: number) => (
              <li key={i} className="flex gap-2 text-xs text-ink-soft">
                <span className="font-bold" style={{ color: e.side === "me" ? "#22c55e" : e.side === "opp" ? "#f87171" : undefined }}>
                  {e.minute}′
                </span>
                <span>{e.text}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* جدول الترتيب */}
        <section className="sheet-card space-y-2 p-4">
          <h3 className="h4">🏆 جدول الترتيب</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-ink-soft">
                <th className="p-1 text-start">#</th>
                <th className="p-1 text-start">النادي</th>
                <th className="p-1">لعب</th>
                <th className="p-1">ف</th>
                <th className="p-1">ت</th>
                <th className="p-1">خ</th>
                <th className="p-1">له</th>
                <th className="p-1">عليه</th>
                <th className="p-1">+/-</th>
                <th className="p-1">نقاط</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((s) => (
                <tr
                  key={s.club_id}
                  className={`border-t border-paper-3 ${s.club_id === club.id ? "bg-marker/10 font-extrabold" : ""}`}
                >
                  <td className="p-1 text-start">{s.rank}</td>
                  <td className="p-1 text-start">
                    {s.club_name}{s.is_ai && <span className="text-[10px] text-ink-soft"> 🤖</span>}
                  </td>
                  <td className="p-1 text-center">{s.played}</td>
                  <td className="p-1 text-center">{s.won}</td>
                  <td className="p-1 text-center">{s.drawn}</td>
                  <td className="p-1 text-center">{s.lost}</td>
                  <td className="p-1 text-center">{s.goals_for}</td>
                  <td className="p-1 text-center">{s.goals_against}</td>
                  <td className="p-1 text-center">{s.goals_diff > 0 ? `+${s.goals_diff}` : s.goals_diff}</td>
                  <td className="p-1 text-center font-extrabold">{s.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <div className="space-y-4">
          {/* المباريات القادمة */}
          <section className="sheet-card space-y-2 p-4">
            <h3 className="h4">📅 المباريات القادمة</h3>
            {upcoming.length === 0 ? (
              <p className="text-xs text-ink-soft">مفيش مباريات مستنية — موسمك خلص 🏁</p>
            ) : (
              upcoming.map((f) => (
                <div key={f.id} className="flex items-center gap-2 text-sm">
                  <span className="tag text-[10px]">ج{f.matchday}</span>
                  <span>{f.home_club_id === club.id ? `${club.name} × ${nameOf(f.away_club_id)}` : `${nameOf(f.home_club_id)} × ${club.name}`}</span>
                  <span className="ms-auto text-[10px] text-ink-soft">{f.home_club_id === club.id ? "أرضك" : "بره"}</span>
                </div>
              ))
            )}
          </section>

          {/* آخر النتائج */}
          <section className="sheet-card space-y-2 p-4">
            <h3 className="h4">📜 آخر النتائج</h3>
            {recent.length === 0 ? (
              <p className="text-xs text-ink-soft">لسه لعبتش — العب مباراة الدوري الأول.</p>
            ) : (
              recent.map((f) => {
                const p = fixturePerspective(f, club.id);
                if (!p) return null;
                return (
                  <div key={f.id} className="flex items-center gap-2 text-sm">
                    <span className="tag text-[10px]">ج{f.matchday}</span>
                    <span>{nameOf(f.home_club_id === club.id ? f.away_club_id : f.home_club_id)}</span>
                    <span className="ms-auto font-extrabold">{p.my_goals} - {p.opp_goals}</span>
                    <span className={`text-[10px] font-bold ${p.result === "win" ? "text-green-600" : p.result === "draw" ? "text-ink-soft" : "text-red-500"}`}>
                      {resultLabel(p.result)}
                    </span>
                  </div>
                );
              })
            )}
          </section>
        </div>
      </div>

      <p className="text-xs text-ink-soft">
        المكافأة الوحيدة فوز المباراة: 🪙 {LEAGUE_WIN_COINS} بسقف {LEAGUE_WIN_DAILY_CAP}/يوم (نفس عقد db/141) —
        والترتيب بيتحدّث للطرفين على السيرفر. مباريات AI×AI بتتحل مع جولة كل مدير.
      </p>
    </PageShell>
  );
}
