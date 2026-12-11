// ===========================================================================
// MAGICLY — Community C33: Reactions batch API
// POST /api/community/reactions — عدّادات التفاعلات لدفعة منشورات (للفيد)
// body: { postIds: string[] } (حتى 50)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, type SupabaseClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const body = await req.json().catch(() => null);
    const postIds = Array.isArray(body?.postIds)
      ? body.postIds.filter((x: unknown) => typeof x === "string" && UUID_RE.test(x)).slice(0, 50)
      : [];
    if (postIds.length === 0) {
      return NextResponse.json({ success: true, perPost: {} });
    }

    const { data, error } = await auth.client
      .from("community_post_reactions")
      .select("post_id, reaction, user_id")
      .in("post_id", postIds);
    if (error) {
      console.error("[community/reactions-batch] error:", error);
      return NextResponse.json({ success: false, error: "Failed to load reactions." }, { status: 500 });
    }

    const perPost: Record<string, { counts: Record<string, number>; myReactions: string[] }> = {};
    for (const pid of postIds) perPost[pid] = { counts: {}, myReactions: [] };
    for (const row of data ?? []) {
      const bucket = perPost[row.post_id];
      if (!bucket) continue;
      bucket.counts[row.reaction] = (bucket.counts[row.reaction] ?? 0) + 1;
      if (row.user_id === auth.user.id) bucket.myReactions.push(row.reaction);
    }

    return NextResponse.json({ success: true, perPost });
  } catch (e) {
    console.error("[community/reactions-batch] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
