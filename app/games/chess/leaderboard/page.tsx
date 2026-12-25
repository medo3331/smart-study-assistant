"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import { status, findKing, type GameState } from "@/lib/games/chess/engine";
import {
  TIME_CONTROLS, CATEGORY_NAMES, formatClock, remainingMs, rankFor,
  type ChessCategory, type ChessGameRow,
} from "@/lib/games/chess/online";
import { BOARD_THEMES, boardThemeById, loadSettings } from "@/lib/games/chess/boards";
import BoardView from "@/app/games/chess/BoardView";

/**
 * 🏆 المتصدرون + المباريات المباشرة — Phase 3 (Master Spec).
 *
 * - chess_top_players: Top 20 Rating لكل فئة وقت.
 * - chess_live_games: مباريات شغالة قابلة للمشاهدة (spectate) —
 *   القراءة عبر سياسة spectate في db/126.
 */

type TopRow = {
  rank: number; user_id: string; display_name: string | null; handle: string | null;
  code: string | null; rating: number; wins: number; losses: number; draws: number;
};

type LiveRow = {
  game_id: string; category: ChessCategory; initial_seconds: number; increment_seconds: number;
  rated: boolean; white_name: string | null; black_name: string | null; started_at: string;
};

type WeeklyRow = {
  rank: number; user_id: string; display_name: string | null; handle: string | null;
  code: string | null; points: number; wins: number; games: number;
};

type SeasonWinnersRow = {
  season_year: number; season_month: number; category: ChessCategory;
  rank: number; display_name: string | null; handle: string | null;
  code: string | null; coins: number;
};

export default function ChessLeaderboardPage() {
  const { supabase, session } = useAuthUser();
  const [category, setCategory] = useState<ChessCategory>("blitz");
  const [top, setTop] = useState<TopRow[] | null>(null);
  const [weekly, setWeekly] = useState<WeeklyRow[] | null>(null);
  const [season, setSeason] = useState<WeeklyRow[] | null>(null);
  const [seasonWinners, setSeasonWinners] = useState<SeasonWinnersRow[]>([]);
  const [live, setLive] = useState<LiveRow[] | null>(null);
  const [spectating, setSpectating] = useState<ChessGameRow | null>(null);
  const [spectateNames, setSpectateNames] = useState<{ white: string; black: string } | null>(null);
  const [note, setNote] = useState("");

  const loadTop = useCallback(async (c: ChessCategory) => {
    const { data, error } = await supabase.rpc("chess_top_players", { p_category: c });
    if (error) { setNote(error.message); return; }
    setTop((data ?? []) as TopRow[]);
  }, [supabase]);

  const loadLive = useCallback(async () => {
    const { data, error } = await supabase.rpc("chess_live_games");
    if (error) { setNote(error.message); return; }
    setLive((data ?? []) as LiveRow[]);
  }, [supabase]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loadTop is shared with the category switcher; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void loadTop(category); }, [category, loadTop]);

  const loadWeekly = useCallback(async (c: ChessCategory) => {
    const { data, error } = await supabase.rpc("chess_top_weekly", { p_category: c });
    if (error) { setNote(error.message); return; }
    setWeekly((data ?? []) as WeeklyRow[]);
  }, [supabase]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loadWeekly is shared with the category switcher; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void loadWeekly(category); }, [category, loadWeekly]);

  /** 🗓️ موسم الشهر — Top 10 live + جوائز آخر موسم مقفول (الإغلاق lazy من السيرفر) */
  const loadSeason = useCallback(async (c: ChessCategory) => {
    const { data, error } = await supabase.rpc("chess_season_current", { p_category: c });
    if (error) { setNote(error.message); return; }
    setSeason((data ?? []) as WeeklyRow[]);
  }, [supabase]);

  const loadSeasonWinners = useCallback(async () => {
    const { data } = await supabase.rpc("chess_season_last_winners");
    setSeasonWinners(((data ?? []) as unknown) as SeasonWinnersRow[]);
  }, [supabase]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loadSeason is shared with the category switcher; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void loadSeason(category); }, [category, loadSeason]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loadSeasonWinners is shared with refresh flows; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void loadSeasonWinners(); }, [loadSeasonWinners]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial live poll before the interval tick; all setStates resolve after await (async) — the rule cannot see await
    void loadLive();
    const id = window.setInterval(() => void loadLive(), 5000);
    return () => window.clearInterval(id);
  }, [loadLive]);

  // مشاهدة مباراة — poll كل 2 ثانية
  useEffect(() => {
    if (!spectating) return;
    const id = window.setInterval(async () => {
      const { data } = await supabase.from("chess_games").select("*").eq("id", spectating.id).maybeSingle();
      if (data) setSpectating(data as ChessGameRow);
    }, 2000);
    return () => window.clearInterval(id);
  }, [spectating, supabase]);

  const settings = useMemo(() => (typeof window === "undefined" ? null : loadSettings()), []);
  const theme = settings ? boardThemeById(settings.theme) : BOARD_THEMES[0];

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="🏆 متصدرون الشطرنج"
      lede="أقوى ٢٠ لاعب في كل فئة وقت + المباريات الشغالة دلوقتي للمشاهدة."
      action={
        <>
          <Link className="btn btn-quiet text-sm" href="/games/chess/clubs">👥 النوادي</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess/tournaments">⚔️ بطولات</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess/online">🌍 العب أونلاين</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess">♟️ رجوع</Link>
        </>
      }
    >
      {note && <p className="text-sm text-red-500">{note}</p>}

      {/* مشاهدة مباشرة */}
      {spectating && (
        <section className="sheet-card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="h3">
              👀 مشاهدة: {spectateNames?.white ?? "أبيض"} ضد {spectateNames?.black ?? "أسود"}
            </h2>
            <button className="btn btn-quiet text-sm" onClick={() => { setSpectating(null); setSpectateNames(null); }}>✕ قفل المشاهدة</button>
          </div>
          <p className="text-xs text-ink-soft">
            {CATEGORY_NAMES[spectating.category]} · {Math.round(spectating.initial_seconds / 60)}+{spectating.increment_seconds}
            {spectating.status === "finished" && " · انتهت المباراة"}
          </p>
          <div className="mx-auto w-full max-w-[512px] pb-1" dir="ltr">
            <BoardView
              state={spectating.state as unknown as GameState}
              theme={theme}
              pieceSet={settings?.pieceSet ?? "classic"}
              showLegal={false}
              coords={settings?.coords ?? true}
              flipped={false}
              checkedKing={
                status(spectating.state as unknown as GameState) === "check" || status(spectating.state as unknown as GameState) === "checkmate"
                  ? findKing((spectating.state as unknown as GameState).board, spectating.state.turn)
                  : -1
              }
            />
          </div>
          <SpectatorClocks game={spectating} />
        </section>
      )}

      {/* المباريات المباشرة */}
      <section className="sheet-card space-y-2 p-5">
        <h2 className="h3">🔴 مباريات مباشرة دلوقتي</h2>
        {live === null ? (
          <p className="text-sm text-ink-soft">جاري التحميل…</p>
        ) : live.length === 0 ? (
          <p className="text-sm text-ink-soft">مفيش مباريات شغالة دلوقتي — افتح أنت واحدة! 🌍</p>
        ) : (
          <div className="divide-y">
            {live.map((g) => (
              <button
                key={g.game_id}
                className="flex w-full items-center gap-3 px-1 py-2.5 text-right transition hover:bg-[var(--panel-tint)]"
                onClick={() => {
                  void (async () => {
                    const { data } = await supabase.from("chess_games").select("*").eq("id", g.game_id).maybeSingle();
                    if (data) {
                      setSpectating(data as ChessGameRow);
                      setSpectateNames({ white: g.white_name ?? "—", black: g.black_name ?? "—" });
                    }
                  })();
                }}
              >
                <span className="text-xl">♟️</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{g.white_name ?? "—"} ضد {g.black_name ?? "—"}</p>
                  <p className="text-xs text-ink-soft">{CATEGORY_NAMES[g.category]} · {Math.round(g.initial_seconds / 60)}+{g.increment_seconds} · {g.rated ? "مرتبة" : "ودية"}</p>
                </div>
                <span className="text-xs font-bold text-marker">شاهد 👀</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* المتصدرون */}
      <section className="sheet-card space-y-3 p-5">
        <h2 className="h3">🏆 Top 20 — Rating</h2>
        <div className="flex flex-wrap gap-2">
          {TIME_CONTROLS.map((t) => (
            <button
              key={t.category}
              className={`btn text-sm ${category === t.category ? "btn-marker" : "btn-quiet"}`}
              onClick={() => setCategory(t.category)}
            >
              {CATEGORY_NAMES[t.category]}
            </button>
          ))}
        </div>
        {top === null ? (
          <p className="text-sm text-ink-soft">جاري التحميل…</p>
        ) : top.length === 0 ? (
          <p className="text-sm text-ink-soft">لسه مفيش لاعبين مصنفين في {CATEGORY_NAMES[category]} — كن أول واحد! ♟️</p>
        ) : (
          <ol className="divide-y">
            {top.map((r) => (
              <li key={r.user_id} className="flex items-center gap-3 py-2.5">
                <span className={`mono w-8 text-center text-sm font-bold ${r.rank === 1 ? "text-yellow-500" : r.rank === 2 ? "text-zinc-400" : r.rank === 3 ? "text-amber-600" : "text-ink-soft"}`}>
                  {r.rank}
                </span>
                <span className="text-xl">{r.rank === 1 ? "👑" : r.rank <= 3 ? "🏅" : "♟️"}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">
                    {r.display_name ?? "لاعب"}
                    <span className="ml-2 text-xs" style={{ color: rankFor(r.rating).color }}>
                      {rankFor(r.rating).emoji} {rankFor(r.rating).name}
                    </span>
                  </p>
                  {r.handle && <p className="truncate text-xs text-ink-soft">@{r.handle}</p>}
                </div>
                <span className="mono text-sm font-bold text-marker">{r.rating}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="text-xs text-ink-soft">الترتيب بـ Rating لكل فئة وقت — {session.status === "ready" ? "إلعب مباريات مرتبة عشان تدخل القايمة" : "سجّل الدخول وابدأ تنافس"}.</p>
      </section>

      {/* أسبوعي — نقاط آخر ٧ أيام */}
      <section className="sheet-card space-y-3 p-5">
        <h2 className="h3">🔥 متصدرون الأسبوع (٧ أيام)</h2>
        <p className="text-xs text-ink-soft">نقاط: فوز 3 · تعادل 1 — في {CATEGORY_NAMES[category]}</p>
        {weekly === null ? (
          <p className="text-sm text-ink-soft">جاري التحميل…</p>
        ) : weekly.length === 0 ? (
          <p className="text-sm text-ink-soft">لسه مفيش مباريات مرتبة الأسبوع ده في {CATEGORY_NAMES[category]}.</p>
        ) : (
          <ol className="divide-y">
            {weekly.map((w) => (
              <li key={w.user_id} className="flex items-center gap-3 py-2.5">
                <span className={`mono w-7 text-center text-sm font-bold ${w.rank === 1 ? "text-yellow-500" : w.rank === 2 ? "text-zinc-400" : w.rank === 3 ? "text-amber-600" : "text-ink-soft"}`}>{w.rank}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{w.display_name ?? "لاعب"}</p>
                  <p className="text-xs text-ink-soft">{w.games} مباراة</p>
                </div>
                <span className="mono text-sm font-bold text-marker">{w.points} نقطة</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      {/* 🗓️ موسم الشهر — جوائز Top 3 بتتحول Coins أول ما الشهر يخلص */}
      <section className="sheet-card space-y-3 p-5">
        <h2 className="h3">🗓️ موسم الشهر — {CATEGORY_NAMES[category]}</h2>
        <p className="text-xs text-ink-soft">نقاط الموسم من أول يوم في الشهر: فوز 3 · تعادل 1 — أول ما الشهر يخلص، الـ Top 3 بيكمّلوا جوائز تلقائيًا: 🥇 200 🪙 · 🥈 150 🪙 · 🥉 100 🪙</p>
        {season === null ? (
          <p className="text-sm text-ink-soft">جاري التحميل…</p>
        ) : season.length === 0 ? (
          <p className="text-sm text-ink-soft">مفيش مباريات مرتبة في الموسم ده لسه في {CATEGORY_NAMES[category]} — إنت اللي هتفتحها؟ ♟️</p>
        ) : (
          <ol className="divide-y">
            {season.map((w) => (
              <li key={w.user_id} className="flex items-center gap-3 py-2.5">
                <span className={`mono w-7 text-center text-sm font-bold ${w.rank === 1 ? "text-yellow-500" : w.rank === 2 ? "text-zinc-400" : w.rank === 3 ? "text-amber-600" : "text-ink-soft"}`}>{w.rank}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{w.display_name ?? "لاعب"}</p>
                  <p className="text-xs text-ink-soft">{w.games} مباراة</p>
                </div>
                <span className="mono text-sm font-bold text-marker">{w.points} نقطة</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* 🏅 جوائز آخر موسم */}
      {seasonWinners.length > 0 && (
        <section className="sheet-card space-y-2 p-5">
          <h2 className="h3">
            🏅 جوائز موسم {String(seasonWinners[0].season_month).padStart(2, "0")}/{seasonWinners[0].season_year} — اتمنحت بالكامل 🎉
          </h2>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {seasonWinners.map((w) => (
              <p key={`${w.category}-${w.rank}-${w.season_month}`} className="text-sm">
                <span className="font-bold">{w.rank === 1 ? "🥇" : w.rank === 2 ? "🥈" : "🥉"} {CATEGORY_NAMES[w.category]}</span>
                {" "}{w.display_name ?? "لاعب"} <span className="text-xs text-ink-soft">· +{w.coins} 🪙</span>
              </p>
            ))}
          </div>
        </section>
      )}
    </PageShell>
  );
}

/** ساعات المشاهدة — قراءة بس */
function SpectatorClocks({ game }: { game: ChessGameRow }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  if (game.status !== "active") return null;
  const rem = remainingMs(game, now);
  return (
    <div className="flex gap-2 text-sm">
      <span className={`mono rounded-lg px-3 py-1 font-bold ${game.state.turn === "w" ? "bg-ink/5" : "opacity-60"}`} dir="ltr">
        ⬜ {formatClock(rem.white)}
      </span>
      <span className={`mono rounded-lg px-3 py-1 font-bold ${game.state.turn === "b" ? "bg-ink/5" : "opacity-60"}`} dir="ltr">
        ⬛ {formatClock(rem.black)}
      </span>
    </div>
  );
}
