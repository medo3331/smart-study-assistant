"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import PitchLive from "@/app/games/football/components/PitchLive";
import { formatEgp } from "@/lib/games/football-cash";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  SEASON_ROUNDS, tierLeagueName, resultLabel,
  type SeasonStatus, type SeasonPlayResult, type SeasonStandingsRow,
} from "@/lib/games/football-season";

/**
 * 🌍 OSM Magicly Edition — محرك المواسم والعالم الثابت (db/147).
 *
 * موسمك في دوري النيل الممتاز (درجة ١) أو دوري القارات (درجة ٢): 17 جولة
 * ضد نوادي العالم الثابتة — الجولة بتنلعب محاكاة سيرفر (football_season_play)
 * وتتحل باقي مبارياتها بين نوادي العالم، والفوز مكافأته عبر award_coins
 * ('football_league_win' — سقف db/141). آخر الجولات بتحدد البطل والترقية/الهبوط
 * وبتفتح موسم جديد تلقائيًا في درجتك الجديدة.
 */

/** وسم مصير الموسم في التاريخ */
function outcomeBadge(h: { champion: string | null; user_rank: number | null; outcome: string | null; tier: number }) {
  if (h.champion) return { text: "🏆 بطل", bg: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" };
  if (h.outcome === "promoted") return { text: "⬆️ ترقية", bg: "rgba(34,197,94,0.14)", color: "#86efac" };
  if (h.outcome === "relegated") return { text: "⬇️ هبوط", bg: "rgba(248,113,113,0.15)", color: "#fecaca" };
  return { text: `المركز ${h.user_rank ?? "—"}`, bg: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" };
}

export default function SeasonPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<{ id: string; name: string; primary_color: string } | null>(null);
  const [status, setStatus] = useState<SeasonStatus | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [lastResult, setLastResult] = useState<SeasonPlayResult | null>(null);
  const [liveDone, setLiveDone] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, b, s] = await Promise.all([
      supabase.from("football_clubs").select("id, name, primary_color").maybeSingle(),
      supabase.rpc("coin_balance"),
      supabase.rpc("football_season_status"),
    ]);
    if (!b.error) setBalance((b.data as number) ?? 0);
    if (c.error || !c.data) {
      setClub(null);
      setStatus(null);
      setReady(true);
      return;
    }
    setClub(c.data as { id: string; name: string; primary_color: string });
    if (!s.error) setStatus((s.data as SeasonStatus) ?? null);
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with join refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(); }, [load]);

  const join = async () => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLiveDone(true);
    const { error } = await supabase.rpc("football_season_join");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote("اتفتح موسمك في دوري النيل الممتاز! ⚽ 17 جولة قدامك — بالتوفيق يا مدير.");
    await load();
  };

  const play = async () => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLastResult(null); setLiveDone(false);
    const { data, error } = await supabase.rpc("football_season_play");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as SeasonPlayResult;
    setLastResult(r);
    setNoteKind("ok");
    setNote(
      r.result === "win"
        ? `فوز ${r.my_goals}-${r.opp_goals} على ${r.opponent} 🎉 — 💵 +${formatEgp(r.cash ?? 0)}${r.coins > 0 ? ` · 🪙 +${r.coins}` : ""}`
        : r.result === "draw"
          ? `تعادل ${r.my_goals}-${r.opp_goals} مع ${r.opponent}`
          : `خسارة ${r.my_goals}-${r.opp_goals} قدام ${r.opponent}`,
    );
    await load();
  };

  if (!ready) {
    return <FootballShell eyebrow="Magic Football — OSM" title="🌍 مواسم العالم الثابت"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  }

  // محتاج نادي الأول
  if (!club) {
    return (
      <FootballShell eyebrow="Magic Football — OSM" title="🌍 مواسم العالم الثابت" lede="المواسم محتاجة نادي — اعمله الأول وسجّل تشكيلتك.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  const season = status?.season ?? null;
  const standings: SeasonStandingsRow[] = status?.standings ?? [];
  const mine = standings.find((s) => s.is_user) ?? null;

  // مفيش موسم — كارت الانضمام
  if (!season) {
    return (
      <FootballShell
        eyebrow="Magic Football — OSM"
        title="🌍 مواسم العالم الثابت"
        lede={`العالم الثابت: درجتان ثابتتان — «${tierLeagueName(1)}» (١٨ نادي مصري الخلق) و«${tierLeagueName(2)}» (١٨ نادي عالمي). موسمك = ناديك + نوادي العالم: 17 جولة، بطل، ترقية وهبوط.`}
        action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
      >
        {note && (
          <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>{note}</p>
        )}
        <section className="fb-card flex flex-col items-center gap-3 p-8 text-center">
          <p className="text-5xl">🌍⚽</p>
          <h2 className="text-lg font-black">ابدأ موسمك في {tierLeagueName(1)}</h2>
          <p className="fb-muted max-w-md text-sm">
            السيرفر هيسجّل ناديك جنب ١٨ نادي العالم الثابت، ويولّد جدول 17 جولة —
            جولة كل مرة بتحل معاها مباريات الباقيين، والفوز 🪙 بسقف يومي (عقد db/141).
          </p>
          <button onClick={join} disabled={busy} className="fb-btn fb-btn-gold fb-pulse mx-auto">
            {busy ? "…" : "🌍 ابدأ الموسم ١"}
          </button>
        </section>
      </FootballShell>
    );
  }

  const active = season.status === "active";
  const next = status?.next ?? null;
  const lastResults = status?.last_results ?? [];
  const history = status?.history ?? [];
  const roundPct = Math.min(100, Math.round(((active ? season.matchday - 1 : SEASON_ROUNDS) / SEASON_ROUNDS) * 100));
  const tierName = tierLeagueName(season.tier);

  return (
    <FootballShell
      eyebrow="Magic Football — OSM"
      title={`🌍 ${tierName}`}
      lede={`موسمك رقم ${season.number} — ${active ? "شغّال" : "اتختم"} — أندية العالم ثابتة، وقوة نوادي درجتك هي اللي بتنلعب.`}
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (noteKind === "err" || liveDone) && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>{note}</p>
      )}

      {/* بانر الدوري + شريط تقدم الموسم (جولة X/17) */}
      <section className="fb-card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="fb-pill" style={{ background: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" }}>
            🏆 {tierName} · موسم {season.number}
          </span>
          {season.champion && (
            <span className="fb-pill" style={{ background: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" }}>
              🥇 البطل: {season.champion}
            </span>
          )}
          {season.outcome && (
            <span className="fb-pill" style={{
              background: season.outcome === "promoted" ? "rgba(34,197,94,0.14)" : "rgba(248,113,113,0.15)",
              color: season.outcome === "promoted" ? "#86efac" : "#fecaca",
            }}>
              {season.outcome === "promoted" ? "⬆️ ترقية" : "⬇️ هبوط"}
            </span>
          )}
          {balance != null && <span className="fb-muted ms-auto text-xs">🪙 {balance.toLocaleString("en")}</span>}
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] fb-muted">
            <span>تقدم الموسم</span>
            <span className="fb-clock">جولة {active ? season.matchday : SEASON_ROUNDS}/{SEASON_ROUNDS}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.08)" }}>
            <div className="h-full rounded-full" style={{ width: `${roundPct}%`, background: "var(--fb-gold)" }} />
          </div>
        </div>
      </section>

      {/* جولتك الحالية — زر ذهبي نابض → العرض الحي */}
      {active && next && (
        <section className="fb-card space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-black">⚽ جولتك الحالية — الجولة {next.matchday}</h3>
            <span className="fb-pill" style={{
              background: next.home ? "rgba(34,197,94,0.14)" : "rgba(255,255,255,0.08)",
              color: next.home ? "#86efac" : "var(--fb-muted)",
            }}>
              {next.home ? "على أرضك" : "بره الديار"}
            </span>
            <button
              onClick={play}
              disabled={busy}
              className="fb-btn fb-btn-gold fb-pulse ms-auto text-sm"
              title={`الخصم: ${next.opponent} (قوة ${next.opp_base_rating})`}
            >
              {busy ? "…جاري اللعب" : `⚽ العب الجولة ${next.matchday} ضد ${next.opponent}`}
            </button>
          </div>
          {lastResult && (
            <PitchLive
              key={`${lastResult.season_id}-${lastResult.matchday}`}
              events={lastResult.events}
              myGoals={lastResult.my_goals}
              oppGoals={lastResult.opp_goals}
              myName={club.name}
              oppName={lastResult.opponent}
              myColor={club.primary_color}
              onDone={() => setLiveDone(true)}
            />
          )}
          {/* نتايج باقي الجولة (AI × AI) */}
          {lastResult && lastResult.others.length > 0 && liveDone && (
            <div className="fb-card space-y-1.5 px-3 py-2">
              <p className="text-xs font-black fb-muted">📢 باقي نتايج الجولة {lastResult.matchday}</p>
              {lastResult.others.map((o, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span className="truncate">{o.home}</span>
                  <span className="fb-score shrink-0 text-white">{o.home_goals} - {o.away_goals}</span>
                  <span className="truncate">{o.away}</span>
                </div>
              ))}
            </div>
          )}
          {lastResult?.season_done && (
            <p className="fb-card px-3 py-2 text-sm fb-gold">
              🏁 الموسم اتختم! البطل: {lastResult.champion} — مركزك {lastResult.user_rank}
              {lastResult.champion === club.name && " — 🏆 كأس الدوري اتسجّل في خزانتك!"}
              {lastResult.outcome === "promoted" && " — ⬆️ طلعت للدرجة الأعلى وموسم جديد اتفتح!"}
              {lastResult.outcome === "relegated" && " — ⬇️ نزلت درجة وموسم جديد اتفتح!"}
              {!lastResult.outcome && " — موسم جديد اتفتح في نفس الدرجة."}
            </p>
          )}
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* جدول الترتيب — fb-table وصفك data-me */}
        <section className="fb-card space-y-3 p-4">
          <h3 className="text-base font-black">🏆 جدول الترتيب — {tierName}</h3>
          <div className="overflow-x-auto">
            <table className="fb-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>النادي</th>
                  {["قوة", "لعب", "ف", "ت", "خ", "له", "عليه", "+/-", "نقاط"].map((h) => (
                    <th key={h} style={{ textAlign: "center" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => (
                  <tr key={s.club_name} data-me={s.is_user ? "true" : undefined} style={s.is_user ? { fontWeight: 900 } : undefined}>
                    <td>
                      <span className="inline-flex items-center font-black" style={{
                        color: s.rank <= 2 ? "var(--fb-gold)" : s.rank >= 15 ? "#f87171" : undefined,
                      }}>
                        {s.rank}
                      </span>
                    </td>
                    <td>
                      <span className="flex items-center gap-2">
                        <span
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[9px] font-black"
                          style={{
                            background: s.primary_color, color: s.secondary_color,
                            border: s.is_user ? "1px solid var(--fb-gold)" : "1px solid rgba(255,255,255,0.15)",
                          }}
                        >
                          {s.short_name || s.club_name.slice(0, 2)}
                        </span>
                        <span className="truncate">{s.club_name}{!s.is_user && <span className="text-[10px] opacity-60"> 🤖</span>}</span>
                      </span>
                    </td>
                    <td className="text-center">{s.base_rating}</td>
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
                ))}
              </tbody>
            </table>
          </div>
          <p className="fb-muted text-[11px]">
            🥇 البطل بياخد الكأس · أول ٤ في {tierLeagueName(2)} يطلعوا · آخر ٤ في {tierLeagueName(1)} ينزلوا.
          </p>
        </section>

        <div className="space-y-4">
          {/* آخر ٥ نتايج */}
          <section className="fb-card space-y-2 p-4">
            <h3 className="text-base font-black">📜 آخر النتايج</h3>
            {lastResults.length === 0 ? (
              <p className="fb-muted text-xs">لسه لعبتش — العب جولتك الأول.</p>
            ) : (
              lastResults.map((r) => (
                <div key={r.matchday} className="fb-card fb-card-hover flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>ج{r.matchday}</span>
                  <span>ضد {r.opponent}</span>
                  <span className="fb-score ms-auto text-base text-white">{r.my_goals} - {r.opp_goals}</span>
                  <span className="fb-pill" style={{
                    background: r.result === "win" ? "rgba(245,197,24,0.18)" : r.result === "loss" ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.08)",
                    color: r.result === "win" ? "var(--fb-gold)" : r.result === "loss" ? "#fecaca" : "var(--fb-muted)",
                  }}>
                    {resultLabel(r.result)}
                  </span>
                </div>
              ))
            )}
          </section>

          {/* آخر مواسمك — بطل/ترقية/هبوط */}
          <section className="fb-card space-y-2 p-4">
            <h3 className="text-base font-black">🗄️ آخر مواسمك</h3>
            {history.length === 0 ? (
              <p className="fb-muted text-xs">ده أول موسم ليك — التاريخ بيبدأ من هنا.</p>
            ) : (
              history.map((h) => {
                const badge = outcomeBadge(h);
                return (
                  <div key={h.number} className="fb-card fb-card-hover flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                    <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>موسم {h.number}</span>
                    <span className="truncate">{tierLeagueName(h.tier)}</span>
                    <span className="fb-pill ms-auto" style={{ background: badge.bg, color: badge.color }}>{badge.text}</span>
                  </div>
                );
              })
            )}
          </section>
        </div>
      </div>

      <p className="fb-muted text-xs">
        المكافأة الوحيدة فوز الجولة عبر award_coins (نفس عقد db/141) — المحاكاة والمباريات
        والترتيب كلها سيرفر-أوثوريتيتيف، والجوائز (كأس/ترقية/هبوط) بتتحدد عند الجولة {SEASON_ROUNDS}.
      </p>
    </FootballShell>
  );
}
