"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageShell, DataNotice } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  TIME_CONTROLS, CATEGORY_NAMES, type ChessCategory,
} from "@/lib/games/chess/online";

/**
 * 🏆 بطولات الشطرنج — Phase 4 (Master Spec) — نمط Arena:
 *   أي مباراة مرتبة في فئة البطولة أثناء مديتها بتحسب نقاط تلقائيًا
 *   (فوز 3 · تعادل 1 · خسارة 0) لكل المشتركين — والترتيب حي.
 */

type TournamentRow = {
  id: string;
  name: string;
  category: ChessCategory;
  status: "active" | "finished";
  ends_at: string;
  players: number;
  created_by_name: string | null;
};

type StandingRow = {
  rank: number; user_id: string; display_name: string | null; handle: string | null;
  code: string | null; points: number; wins: number; draws: number; losses: number;
};

function timeLeft(endsAt: string): string {
  const ms = new Date(endsAt).getTime() - Date.now();
  if (ms <= 0) return "انتهت";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h >= 1 ? `باقي ${h} س ${m} د` : `باقي ${m} دقيقة`;
}

export default function ChessTournamentsPage() {
  const { supabase, session } = useAuthUser();
  const [tournaments, setTournaments] = useState<TournamentRow[] | null>(null);
  const [openStandings, setOpenStandings] = useState<string | null>(null);
  const [standings, setStandings] = useState<StandingRow[]>([]);
  const [note, setNote] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ChessCategory>("blitz");
  const [hours, setHours] = useState(24);
  // طابع زمني للرندر — Date.now() أثناء الرندر مخالف لقواعد purity؛ بيتحدّث مع كل تحميل للبطولات
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("chess_tournament_list");
    if (error) { setNote(error.message); return; }
    setTournaments((data ?? []) as TournamentRow[]);
    setNowMs(Date.now());
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with create/join handlers and the interval; setState is part of the async fetch lifecycle, not render sync
    void load();
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [load]);

  const toggleStandings = async (tid: string) => {
    if (openStandings === tid) { setOpenStandings(null); return; }
    const { data, error } = await supabase.rpc("chess_tournament_standings", { p_tournament_id: tid });
    if (error) { setNote(error.message); return; }
    setStandings((data ?? []) as StandingRow[]);
    setOpenStandings(tid);
  };

  const join = async (tid: string) => {
    const { error } = await supabase.rpc("chess_tournament_join", { p_tournament_id: tid });
    if (error) { setNote(error.message); return; }
    await load();
  };

  const create = async () => {
    if (session.status !== "ready") return;
    const { data, error } = await supabase.rpc("chess_tournament_create", {
      p_name: name.trim(), p_category: category, p_duration_hours: hours,
    });
    if (error) { setNote(error.message); return; }
    setCreating(false);
    setName("");
    await load();
    const tid = Array.isArray(data) ? data[0] : data;
    if (tid) await toggleStandings(tid as string);
  };

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="🏆 بطولات الشطرنج"
      lede="بطولات Arena — إلعب أي مباراة مرتبة في فئة البطولة والنقاط بتتحسب لوحدها: فوز 3 · تعادل 1."
      action={
        <>
          <button className="btn btn-marker text-sm" onClick={() => setCreating(true)}>＋ بطولة جديدة</button>
          <Link className="btn btn-quiet text-sm" href="/games/chess/leaderboard">🏆 المتصدرون</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess">♟️ رجوع</Link>
        </>
      }
    >
      {note && <DataNotice message={note} />}

      {/* إنشاء بطولة */}
      {creating && (
        <section className="sheet-card space-y-3 p-5">
          <h2 className="h3">بطولة جديدة — تبدأ فورًا</h2>
          <input
            className="input w-full"
            placeholder="اسم البطولة (مثال: بطولة كلية الهندسة ⚔️)"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            {TIME_CONTROLS.map((t) => (
              <button key={t.category} className={`btn text-sm ${category === t.category ? "btn-marker" : "btn-quiet"}`} onClick={() => setCategory(t.category)}>
                {CATEGORY_NAMES[t.category]}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {[3, 24, 72].map((h) => (
              <button key={h} className={`btn text-sm ${hours === h ? "btn-marker" : "btn-quiet"}`} onClick={() => setHours(h)}>
                {h === 24 ? "يوم كامل" : h === 3 ? "٣ ساعات" : "٣ أيام"}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button className="btn btn-marker" disabled={name.trim().length < 3 || session.status !== "ready"} onClick={create}>
              ابدأ البطولة
            </button>
            <button className="btn btn-quiet" onClick={() => setCreating(false)}>إلغاء</button>
          </div>
          <p className="text-xs text-ink-soft">أنت هتكون مشترك تلقائيًا — شارك اللينك وزمايلك ينضموا ويحاولوا يسبقوك.</p>
        </section>
      )}

      {/* قايمة البطولات */}
      <section className="sheet-card space-y-2 p-5">
        <h2 className="h3">البطولات</h2>
        {tournaments === null ? (
          <p className="text-sm text-ink-soft">جاري التحميل…</p>
        ) : tournaments.length === 0 ? (
          <p className="text-sm text-ink-soft">مفيش بطولات لسه — اعمل أول بطولة ودعوة زمايلك! ⚔️</p>
        ) : (
          <div className="divide-y">
            {tournaments.map((t) => {
              const active = t.status === "active" && new Date(t.ends_at).getTime() > nowMs;
              return (
                <div key={t.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-2xl">{active ? "⚔️" : "🏁"}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{t.name}</p>
                      <p className="text-xs text-ink-soft">
                        {CATEGORY_NAMES[t.category]} · {t.players} لاعب · بواسطة {t.created_by_name ?? "—"}
                      </p>
                    </div>
                    <span className={`tag ${active ? "text-emerald-600" : "opacity-70"}`}>
                      {active ? timeLeft(t.ends_at) : "انتهت"}
                    </span>
                    {active && session.status === "ready" && (
                      <button className="btn btn-quiet text-xs" onClick={() => join(t.id)}>انضمّ</button>
                    )}
                    <button className="btn btn-quiet text-xs" onClick={() => toggleStandings(t.id)}>
                      {openStandings === t.id ? "اخفِ الترتيب" : "الترتيب 📊"}
                    </button>
                  </div>
                  {openStandings === t.id && (
                    <div className="mt-2">
                      {standings.length === 0 ? (
                        <p className="px-1 py-2 text-xs text-ink-soft">لسه مفيش مشتركين.</p>
                      ) : (
                        <ol className="divide-y rounded-xl border border-black/10">
                          {standings.map((s) => (
                            <li key={s.user_id} className="flex items-center gap-3 px-3 py-2">
                              <span className={`mono w-7 text-center text-sm font-bold ${s.rank === 1 ? "text-yellow-500" : s.rank === 2 ? "text-zinc-400" : s.rank === 3 ? "text-amber-600" : "text-ink-soft"}`}>{s.rank}</span>
                              <span>{s.rank === 1 ? "👑" : s.rank <= 3 ? "🏅" : "♟️"}</span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-bold">{s.display_name ?? "لاعب"}</p>
                              </div>
                              <span className="text-xs text-ink-soft">{s.wins}ف · {s.draws}ت · {s.losses}خ</span>
                              <span className="mono w-10 text-center text-sm font-bold text-marker">{s.points}</span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <p className="text-xs text-ink-soft">النقاط بتتحسب من أي مباراة مرتبة في فئة البطولة أثناء مديتها — حتى من البحث السريع أو الغرف الخاصة.</p>
      </section>
    </PageShell>
  );
}
