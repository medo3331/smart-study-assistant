"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import PitchLive from "@/app/games/football/components/PitchLive";
import { formatEgp } from "@/lib/games/football-cash";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  AI_CLUB_NAMES,
  CUP_WIN_COINS,
  ROUND_LABELS,
  type CupListItem,
  type CupMatchView,
  type CupPlayResult,
  type CupState,
} from "@/lib/games/football-cup";

/**
 * 🏆 Magic Cup (Phase 5 — خروج المغلوب).
 *
 * كل حاجة عبر RPCs سيرفر-أوثوريتيتيف (db/144): list / join / play / state.
 * المحاكاة والمكافأة (award_coins — ٥٠ كوين، سقف ١/يوم) كلها سيرفر-سايد.
 * الشجرة بتتعرض كأعمدة بث (ربع/نصف/نهائي) بمواجهات fb-bracket-match،
 * وماتشك بيتعرض حيًا على الملعب بمكوّن PitchLive.
 */

const STATUS_TAGS: Record<string, { label: string; bg: string; color: string }> = {
  open: { label: "مفتوحة للدخول", bg: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" },
  running: { label: "شغّالة", bg: "rgba(34,197,94,0.15)", color: "#86efac" },
  done: { label: "خلصت", bg: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" },
};

export default function CupPage() {
  const { supabase, session } = useAuthUser();
  const [cups, setCups] = useState<CupListItem[]>([]);
  const [state, setState] = useState<CupState | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [last, setLast] = useState<CupPlayResult | null>(null);
  const [liveDone, setLiveDone] = useState(false);

  const loadList = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const { data, error } = await supabase.rpc("football_cup_list");
    if (!error) setCups(((Array.isArray(data) ? data : [data]) as CupListItem[]) ?? []);
    setReady(true);
    return !error;
  }, [supabase, session.status]);

  const loadState = useCallback(async (cupId: string) => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("football_cup_state", { p_cup_id: cupId });
    if (!error) {
      setState((Array.isArray(data) ? data[0] : data) as CupState);
      setLast(null);
    }
  }, [supabase]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loadList is shared with join/play refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void loadList(); }, [loadList]);

  const join = async (cupId: string | null) => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLast(null);
    const { data, error } = await supabase.rpc("football_cup_join", { p_cup_id: cupId });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as { cup_id: string; status: string };
    setNoteKind("ok");
    setNote(r.status === "running" ? "دخلت الكأس — الشجرة اتبنيت! العب دورك ⚽" : "دخلت الكأس — مستنين باقي الفرق…");
    setLiveDone(true);
    await loadList();
    await loadState(r.cup_id);
  };

  const play = async () => {
    if (!supabase || !state) return;
    setBusy(true); setNote(""); setLast(null); setLiveDone(false);
    const { data, error } = await supabase.rpc("football_cup_play");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as CupPlayResult;
    setLast(r);
    if (r.coins > 0 || (r.cash ?? 0) > 0) {
      setNoteKind("ok");
      setNote(`🏆 كسبت الكأس! 💵 +${formatEgp(r.cash ?? 0)}${r.coins > 0 ? ` · 🪙 +${r.coins}` : ""}`);
    }
    await loadList();
    await loadState(r.cup_id);
  };

  if (!ready) {
    return <FootballShell eyebrow="Magic Football" title="🏆 كأس ماجِك"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  }

  const champion = state?.entries.find((e) => e.placement === 1) ?? null;
  const runnerUp = state?.entries.find((e) => e.placement === 2) ?? null;
  const myNextMatch = state?.rounds
    .flatMap((r) => r.matches)
    .find((m) => !m.played && (m.home.is_me || m.away.is_me)) ?? null;
  const canPlay = state?.cup.status === "running" && myNextMatch != null;
  const myEntryName = state?.entries.find((e) => e.is_me)?.name ?? "ناديك";

  return (
    <FootballShell
      eyebrow="Magic Football — Magic Cup"
      title="🏆 كأس ماجِك"
      lede={`بطولة خروج المغلوب ٨ فرق — البطل ياخد 🪙 ${CUP_WIN_COINS} (سقف مرة/يوم).`}
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (noteKind === "err" || liveDone) && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* قائمة البطولات */}
      <section className="space-y-3">
        {cups.length === 0 && (
          <p className="fb-card px-4 py-3 text-sm fb-muted">
            مفيش بطولات مفتوحة — دخولك هيفتح كأس جديد فورًا ⚽
          </p>
        )}
        {cups.map((c) => {
          const tag = STATUS_TAGS[c.status] ?? STATUS_TAGS.open;
          return (
            <div key={c.id} className="fb-card fb-card-hover space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-black">🏆 {c.name}</h3>
                <span className="fb-pill" style={{ background: tag.bg, color: tag.color }}>{tag.label}</span>
                <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>{c.filled}/{c.size} فرق</span>
                {c.my_joined && (
                  <span className="fb-pill" style={{ background: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" }}>
                    أنت داخل — slot {c.my_slot}
                  </span>
                )}
                <span className="ms-auto flex gap-2">
                  {!c.my_joined && c.status === "open" && (
                    <button onClick={() => join(c.id)} disabled={busy} className="fb-btn fb-btn-gold text-sm">
                      🚪 ادخل الكأس
                    </button>
                  )}
                  <button
                    onClick={() => (state?.cup.id === c.id ? setState(null) : void loadState(c.id))}
                    className="fb-btn fb-btn-ghost text-sm"
                  >
                    {state?.cup.id === c.id ? "إخفاء الشجرة" : "عرض الشجرة"}
                  </button>
                </span>
              </div>
              {/* الأماكن الثمانية */}
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {c.teams.map((t) => (
                  <div key={t.slot}
                    className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs"
                    style={{
                      background: t.is_me ? "rgba(245,197,24,0.1)" : "var(--fb-card)",
                      border: `1px solid ${t.is_me ? "var(--fb-gold)" : "var(--fb-line)"}`,
                      color: t.is_me ? "var(--fb-gold)" : "var(--fb-muted)",
                      fontWeight: t.is_me ? 900 : 500,
                    }}>
                    <span className="opacity-60 text-[10px]">#{t.slot}</span>
                    <span className="truncate">{t.is_ai ? `🤖 ${t.name}` : t.name}</span>
                    {t.placement === 1 && <span>🏆</span>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      {/* شجرة البطولة */}
      {state && (
        <section className="space-y-4">
          {/* بانر البطل — توهج ذهبي لو ناديك بطل */}
          {state.cup.status === "done" && champion && (
            <div
              className={`fb-card p-6 text-center ${champion.is_me ? "fb-pulse" : ""}`}
              style={champion.is_me ? { borderColor: "rgba(245,197,24,0.6)", boxShadow: "0 0 40px rgba(245,197,24,0.25)" } : undefined}
            >
              <p className="text-4xl">🏆</p>
              <p className="text-lg font-black">
                البطل: {champion.name}
                {champion.is_me && <span className="fb-gold"> — ناديك بطل الكأس! 🎉</span>}
              </p>
              {runnerUp && <p className="fb-muted mt-1 text-xs">الوصيف: {runnerUp.name}</p>}
            </div>
          )}

          {/* زر العب دورك */}
          {state.cup.status === "running" && state.entries.some((e) => e.is_me) && (
            <div className="fb-card flex flex-wrap items-center gap-3 p-4">
              <button onClick={play} disabled={busy || !canPlay} className="fb-btn fb-btn-gold fb-pulse text-base">
                {busy ? "⚽ الماتش بيلعب…" : "⚽ العب دورك"}
              </button>
              <span className="fb-muted text-xs">
                {canPlay
                  ? `دورك: ${ROUND_LABELS[myNextMatch.round]} ضد ${myNextMatch.home.is_me ? myNextMatch.away.name : myNextMatch.home.name}`
                  : "مفيش دور متاح لناديك دلوقتي — خرجت أو مستنى حسم المباريات."}
              </span>
            </div>
          )}

          {/* الشجرة — ٣ أعمدة بث: ربع/نصف/نهائي */}
          <div className="flex items-stretch gap-1 overflow-x-auto pb-2">
            {state.rounds.map((r, ri) => (
              <div key={r.round} className="flex min-w-[220px] flex-1 flex-col justify-around gap-3">
                <h3 className="text-center text-[11px] font-extrabold fb-muted">{ROUND_LABELS[r.round] ?? `الدور ${r.round}`}</h3>
                {r.matches.map((m) => (
                  <BracketMatch key={m.id} m={m} isMyNext={myNextMatch?.id === m.id} withConnector={ri < state.rounds.length - 1} />
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* العرض الحي لآخر ماتش لعبتو — PitchLive */}
      {last && (
        <section className="space-y-2">
          <PitchLive
            key={last.match_id}
            events={last.events}
            myGoals={last.my_goals}
            oppGoals={last.opp_goals}
            myName={myEntryName}
            oppName={last.opponent}
            onDone={() => setLiveDone(true)}
          />
          {liveDone && (
            <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
              <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>
                {ROUND_LABELS[last.round] ?? `الدور ${last.round}`}
              </span>
              {last.pens && (
                <span className="fb-pill" style={{
                  background: last.pens_win ? "rgba(245,197,24,0.18)" : "rgba(248,113,113,0.15)",
                  color: last.pens_win ? "var(--fb-gold)" : "#fecaca",
                }}>
                  🥅 ركلات الترجيح: {last.pens_win ? "حسمها ناديك!" : "حسمها الخصم…"}
                </span>
              )}
              {last.coins > 0 && (
                <span className="fb-pill" style={{ background: "rgba(245,197,24,0.18)", color: "var(--fb-gold)" }}>🪙 +{last.coins}</span>
              )}
              {(last.cash ?? 0) > 0 && (
                <span className="fb-pill" style={{ background: "rgba(134,239,172,0.15)", color: "#86efac" }}>💵 +{formatEgp(last.cash ?? 0)}</span>
              )}
            </div>
          )}
        </section>
      )}

      {/* أسماء فرق الـ AI — للعرض المرجعي */}
      <section className="fb-card p-4">
        <p className="fb-muted text-xs">
          🤖 فرق الـ AI في الكأس: {AI_CLUB_NAMES.join(" · ")}
        </p>
      </section>
    </FootballShell>
  );
}

/** مواجهة في الشجرة — data-winner بيخفّت الطرف الخاسر، data-live لماتشك القادم */
function BracketMatch({ m, isMyNext, withConnector }: { m: CupMatchView; isMyNext: boolean; withConnector: boolean }) {
  const winner = m.played && m.home_goals !== null && m.away_goals !== null
    ? m.home_goals > m.away_goals ? "home" : m.home_goals < m.away_goals ? "away" : null
    : null;

  const side = (isHome: boolean) => {
    const s = isHome ? m.home : m.away;
    return (
      <span
        className={`${isHome ? "fb-bracket-home" : "fb-bracket-away"} flex min-w-0 items-center gap-1`}
        style={{ color: s.is_me ? "var(--fb-gold)" : undefined, fontWeight: s.is_me ? 900 : 500 }}
      >
        <span className="truncate">{s.name}</span>
        {s.is_ai && <span className="shrink-0 opacity-60 text-[10px]">🤖</span>}
      </span>
    );
  };

  return (
    <div className="flex items-center">
      <div
        className="fb-bracket-match min-w-0 flex-1 space-y-1 px-3 py-2 text-sm"
        data-winner={winner ?? undefined}
        data-live={isMyNext && !m.played ? "true" : undefined}
      >
        <div className="flex items-center justify-between gap-2">
          {side(true)}
          <span className="fb-score shrink-0 text-sm text-white">
            {m.played ? `${m.home_goals} – ${m.away_goals}` : "vs"}
          </span>
          {side(false)}
        </div>
        {isMyNext && !m.played && <p className="fb-gold text-center text-[10px] font-extrabold">● ماتشك القادم</p>}
        {!m.played && (m.home.slot == null || m.away.slot == null) && (
          <p className="fb-muted text-center text-[10px]">مستنية حسم الدور اللي فات…</p>
        )}
      </div>
      {/* خط توصيل بسيط ناحية العمود اللي بعده */}
      {withConnector && <div className="fb-bracket-line w-4 shrink-0 border-t-2" />}
    </div>
  );
}
