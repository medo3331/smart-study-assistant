"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import { AI_LEVELS, type Difficulty } from "@/lib/games/chess/ai";

/**
 * 📋 مبارياتي — سجل مباريات الشطرنج.
 *
 * - ضد الكمبيوتر: محفوظة محليًا (localStorage) — آخر ٣٠.
 * - الأونلاين: من السيرفر (`chess_games` — db/125) مع النتيجة والخصم
 *   وعدد النقلات — دي تقدر تراجعها من صفحة المراجعة.
 */

type HistoryEntry = {
  at: string; won: boolean; draw: boolean; level: number; personality: string;
  score: number; plies: number; result: string;
};

type OnlineGameRow = {
  id: string; white: string; black: string;
  category: "bullet" | "blitz" | "rapid" | "classical";
  rated: boolean; result: "white" | "black" | "draw" | null;
  moves: { from: number; to: number; promo: string | null }[];
  ended_at: string | null; created_at: string;
};

type OpponentRow = { id: string; display_name: string | null; handle: string | null };

const HISTORY_KEY = "magic-chess-history";
const CATEGORY_NAMES: Record<OnlineGameRow["category"], string> = {
  bullet: "Bullet ⚡", blitz: "Blitz ⚡", rapid: "Rapid ⏱️", classical: "Classical ♟️",
};

function fmtDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ar-EG", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function ChessHistoryPage() {
  const { supabase, session } = useAuthUser();
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [online, setOnline] = useState<OnlineGameRow[]>([]);
  const [opponents, setOpponents] = useState<Record<string, OpponentRow>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrating history from localStorage after mount — intentional external-store sync (SSR-safe)
      setEntries(raw ? (JSON.parse(raw) as HistoryEntry[]) : []);
    } catch {
      setEntries([]);
    }
  }, []);

  // مباريات الأونلاين المنتهية — من السيرفر مباشرة
  useEffect(() => {
    if (!supabase || session.status !== "ready") return;
    const uid = session.user.id;
    void (async () => {
      const { data } = await supabase
        .from("chess_games")
        .select("id,white,black,category,rated,result,moves,ended_at,created_at")
        .or(`white.eq.${uid},black.eq.${uid}`)
        .eq("status", "finished")
        .order("ended_at", { ascending: false, nullsFirst: false })
        .limit(25);
      const rows = (data ?? []) as OnlineGameRow[];
      setOnline(rows);
      // أسماء الخصوم — من profiles
      const ids = [...new Set(rows.map((g) => (g.white === uid ? g.black : g.white)))];
      if (ids.length > 0) {
        const { data: opps } = await supabase
          .from("profiles")
          .select("id,display_name,handle")
          .in("id", ids);
        const map: Record<string, OpponentRow> = {};
        for (const o of (opps ?? []) as OpponentRow[]) map[o.id] = o;
        setOpponents(map);
      }
    })();
  }, [supabase, session]);

  const clear = () => {
    try { localStorage.removeItem(HISTORY_KEY); } catch { /* تجاهل */ }
    setEntries([]);
  };

  const wins = entries?.filter((e) => e.won).length ?? 0;
  const draws = entries?.filter((e) => e.draw).length ?? 0;
  const losses = (entries?.length ?? 0) - wins - draws;

  return (
    <PageShell
      eyebrow="Magicly Chess"
      title="📋 مبارياتي"
      lede="سجل مبارياتك — ضد الكمبيوتر (محفوظة على جهازك) ومباريات الأونلاين (من السيرفر بالنتيجة والخصم)."
      action={
        <>
          <Link className="btn btn-quiet text-sm" href="/games/chess/review">🔍 راجع آخر مباراة</Link>
          <Link className="btn btn-quiet text-sm" href="/games/chess">♟️ رجوع للعب</Link>
        </>
      }
    >
      {entries === null ? (
        <p className="text-sm text-ink-soft">جاري التحميل…</p>
      ) : (
        <>
          {/* 🌐 مباريات الأونلاين — من السيرفر */}
          {session.status === "ready" && (
            <section className="space-y-3">
              <h2 className="text-sm font-bold text-ink-soft">🌐 مباريات الأونلاين</h2>
              {online.length === 0 ? (
                <p className="sheet-card p-4 text-sm text-ink-soft">
                  لسه مفيش مباريات أونلاين محفوظة — <Link className="font-bold text-marker" href="/games/chess/online">العب أول مباراة</Link>
                </p>
              ) : (
                <div className="sheet-card divide-y divide-rule/60 p-0">
                  {online.map((g) => {
                    const uid = session.user?.id;
                    const iAmWhite = g.white === uid;
                    const won = g.result !== null && g.result !== "draw" && (g.result === "white" ? iAmWhite : !iAmWhite);
                    const draw = g.result === "draw";
                    const opp = opponents[iAmWhite ? g.black : g.white];
                    return (
                      <div key={g.id} className="flex items-center gap-3 px-4 py-3">
                        <span className="text-2xl">{won ? "🎉" : draw ? "🤝" : "💀"}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold">
                            {won ? "فوز" : draw ? "تعادل" : "خسارة"} ضد {opp?.display_name ?? opp?.handle ?? "لاعب Magicly"}
                          </p>
                          <p className="truncate text-xs text-ink-soft">
                            {CATEGORY_NAMES[g.category]}{g.rated ? " · Rated" : " · ودّية"} · {g.moves.length} نقلات · {g.ended_at ? fmtDate(g.ended_at) : fmtDate(g.created_at)}
                          </p>
                        </div>
                        <Link className="shrink-0 text-xs font-bold text-marker" href={`/games/chess/review?game=${g.id}`}>🔍 مراجعة</Link>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* 💻 مباريات الكمبيوتر — من localStorage */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-ink-soft">💻 ضد الكمبيوتر</h2>
            {entries.length === 0 ? (
              <section className="sheet-card space-y-2 p-6 text-center">
                <p className="text-4xl">♟️</p>
                <p className="text-sm font-bold">لسه مفيش مباريات محفوظة</p>
                <p className="text-xs text-ink-soft">إلعب أول مباراة ضد الكمبيوتر وهتلاقيها هنا تلقائيًا.</p>
                <Link className="btn btn-marker mx-auto w-fit text-sm" href="/games/chess">ابدأ مباراة</Link>
              </section>
            ) : (
              <>
                <section className="grid grid-cols-4 gap-2 text-center">
                  <StatCard label="المباريات" value={entries.length} tone="normal" />
                  <StatCard label="فوز" value={wins} tone="win" />
                  <StatCard label="تعادل" value={draws} tone="normal" />
                  <StatCard label="خسارة" value={losses} tone="loss" />
                </section>
                <section className="sheet-card divide-y p-0">
                  {entries.map((e, i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-3">
                      <span className="text-2xl">{e.won ? "🎉" : e.draw ? "🤝" : "💀"}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold">
                          {e.result} ضد ماجيك — {AI_LEVELS[e.level as Difficulty]?.label ?? e.level}
                        </p>
                        <p className="truncate text-xs text-ink-soft">
                          {fmtDate(e.at)} · {e.personality} · {Math.ceil(e.plies / 2)} نقلات
                        </p>
                      </div>
                      <span className="mono text-xs font-bold text-ink-soft">{e.score}</span>
                    </div>
                  ))}
                </section>
                <button className="btn btn-quiet mx-auto w-fit text-xs" onClick={clear}>🗑️ مسح السجل</button>
              </>
            )}
          </section>
        </>
      )}
    </PageShell>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number; tone: "normal" | "win" | "loss" }) {
  const color = tone === "win" ? "text-emerald-600" : tone === "loss" ? "text-red-500" : "text-ink";
  return (
    <div className="sheet-card p-3">
      <p className={`mono text-xl font-bold ${color}`}>{value}</p>
      <p className="text-xs text-ink-soft">{label}</p>
    </div>
  );
}
