// ===========================================================================
// MAGICLY — Community C2b: Leaderboard + Trending APIs
// ===========================================================================
// GET /api/community/leaderboard — ترتيب الطلاب حسب XP + ترتيبك أنت
//                                 + لوحة أسبوعية (XP آخر 7 أيام من xp_events)
// GET /api/community/trending    — الهاشتاجات الأكثر نشاطًا آخر 7 أيام
// ===========================================================================

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAuthedClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

type WeeklyRow = {
  rank: number;
  user_id: string;
  display_name: string | null;
  public_user_code: string | null;
  avatar_url: string | null;
  xp: number;
  streak: number | null;
};

/** لوحة الأسبوع: مجموع XP من xp_events آخر 7 أيام — توب 10 + ترتيب المستخدم. */
async function weeklyLeaderboard(
  client: SupabaseClient,
  userId: string,
): Promise<{ weekly: WeeklyRow[]; myWeeklyRank: number | null; myWeeklyXp: number }> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: evs, error } = await client
    .from("xp_events")
    .select("user_id, xp_amount")
    .gte("created_at", since);
  if (error || !evs) return { weekly: [], myWeeklyRank: null, myWeeklyXp: 0 };

  // تجميع XP لكل مستخدم + احتساب ترتيب المستخدم في نفس اللفة
  const totals = new Map<string, number>();
  for (const e of evs as { user_id: string; xp_amount: number }[]) {
    totals.set(e.user_id, (totals.get(e.user_id) ?? 0) + (e.xp_amount ?? 0));
  }
  const myWeeklyXp = totals.get(userId) ?? 0;
  const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const myWeeklyRank = sorted.findIndex(([uid]) => uid === userId);
  const top = sorted.slice(0, 10);
  if (top.length === 0) return { weekly: [], myWeeklyRank: null, myWeeklyXp };

  const topIds = top.map(([uid]) => uid);
  const [profRes, socialRes] = await Promise.all([
    client.from("profiles").select("id, streak").in("id", topIds),
    client.from("social_profiles").select("user_id, display_name, public_user_code, avatar_url").in("user_id", topIds),
  ]);

  const streakById = new Map(((profRes.data ?? []) as { id: string; streak: number | null }[]).map((p) => [p.id, p.streak]));
  const socialById = new Map(((socialRes.data ?? []) as { user_id: string; display_name: string | null; public_user_code: string | null; avatar_url: string | null }[]).map((s) => [s.user_id, s]));

  const weekly: WeeklyRow[] = top.map(([uid, xp], i) => {
    const s = socialById.get(uid);
    return {
      rank: i + 1,
      user_id: uid,
      display_name: s?.display_name ?? null,
      public_user_code: s?.public_user_code ?? null,
      avatar_url: s?.avatar_url ?? null,
      xp,
      streak: streakById.get(uid) ?? null,
    };
  });
  return { weekly, myWeeklyRank: myWeeklyRank >= 0 ? myWeeklyRank + 1 : null, myWeeklyXp };
}

export async function leaderboardHandler() {
  const auth = await getAuthedClient();
  if (!auth) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  const [boardRes, rankRes, weeklyRes] = await Promise.all([
    auth.client.rpc("get_xp_leaderboard", { p_limit: 10 }),
    auth.client.rpc("get_my_leaderboard_rank"),
    weeklyLeaderboard(auth.client, auth.user.id),
  ]);
  if (boardRes.error || rankRes.error) {
    console.error("[community/leaderboard] RPC error:", boardRes.error ?? rankRes.error);
    return NextResponse.json({ success: false, error: "Failed to load leaderboard." }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    leaderboard: boardRes.data ?? [],
    myRank: rankRes.data ?? null,
    weekly: weeklyRes.weekly,
    myWeeklyRank: weeklyRes.myWeeklyRank,
    myWeeklyXp: weeklyRes.myWeeklyXp,
  });
}

export async function GET() {
  return leaderboardHandler();
}
