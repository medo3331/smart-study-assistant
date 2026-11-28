"use client";

// components/magic/MagicLeague.tsx
//
// 🏆 دوري Magic الأسبوعي — ترتيب الطالبين بالكوينز المكتسبة فعليًا
//    خلال الأسبوع (من الاثنين) — server-truth من coin_ledger عبر
//    magic_weekly_league (db/125-magic-league.sql).
//
// ⚠️ محتاج تشغيل db/125-magic-league.sql في Supabase — لو الـ RPC مش موجود
//    الكارت بيظهر برسالة لطيفة بدل ما يكسر الصفحة.

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const supabase = createClient();

interface LeagueRow {
  rank: number;
  user_id: string;
  display_name: string;
  coins: number;
  study_days: number;
  is_you: boolean;
}

interface MyRank {
  rank: number;
  coins: number;
  study_days: number;
}

const ar = (n: number) => n.toLocaleString("ar-EG");

function medal(rank: number): string {
  if (rank === 1) return "🥇";
  if (rank === 2) return "🥈";
  if (rank === 3) return "🥉";
  return `${ar(rank)}`;
}

export function MagicLeague() {
  const [rows, setRows] = useState<LeagueRow[] | null>(null);
  const [me, setMe] = useState<MyRank | null>(null);
  const [missingRpc, setMissingRpc] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [league, mine] = await Promise.all([
        supabase.rpc("magic_weekly_league" as never, { p_limit: 10 }),
        supabase.rpc("my_weekly_league_rank" as never),
      ]);
      if (!alive) return;
      // 42P01 = الجدول/الدالة غير موجودة — db/125 لسه ما اتشغلش
      if (league.error && String((league.error as { code?: string }).code) === "42P01") {
        setMissingRpc(true);
        return;
      }
      if (league.data) setRows(league.data as LeagueRow[]);
      if (mine.data && (mine.data as MyRank[]).length > 0) setMe((mine.data as MyRank[])[0]);
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="rounded-[var(--r-lg)] border border-[var(--color-border)] bg-[var(--color-surface-1)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span aria-hidden className="text-lg">🏆</span>
          <h3 className="text-sm font-black text-ink">دوري Magic الأسبوعي</h3>
        </div>
        <span className="text-[10px] text-ink-soft">بالكوينز المكتسبة — بيتجدّد كل اتنين</span>
      </div>

      {missingRpc ? (
        <p className="mt-2 text-xs text-ink-soft leading-relaxed">
          الدوري لسه محتاج تشغيل <code className="rounded bg-paper-3 px-1">db/125-magic-league.sql</code> في Supabase.
        </p>
      ) : rows === null ? (
        <p className="mt-2 text-xs text-ink-soft">بيجهّز الترتيب...</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-xs text-ink-soft leading-relaxed">
          لسه محدش جمع كوينز الأسبوع ده — كونك أول واحد في الدوري! اذاكر أو خلّص مهمة 🪙
        </p>
      ) : (
        <>
          <ul className="mt-3 space-y-1">
            {rows.slice(0, 10).map((r) => (
              <li
                key={r.user_id}
                className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs ${
                  r.is_you ? "border-2 border-violet-500 bg-violet-500/10 font-black" : "border border-rule bg-paper"
                }`}
              >
                <span className="w-6 shrink-0 text-center font-black">{medal(r.rank)}</span>
                <span className="min-w-0 flex-1 truncate text-ink">
                  {r.display_name}
                  {r.is_you && " (أنت)"}
                </span>
                <span className="shrink-0 text-[10px] text-ink-soft tnum">📚 {ar(r.study_days)} يوم</span>
                <span className="shrink-0 font-bold text-amber-700 tnum">🪙 {ar(r.coins)}</span>
              </li>
            ))}
          </ul>
          {me && !rows.some((r) => r.is_you) && (
            <p className="mt-2 text-[11px] font-bold text-ink-soft tnum">
              ترتيبك الأسبوع ده: #{ar(me.rank)} — 🪙 {ar(me.coins)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
