// ===========================================================================
// MAGICLY — Community C33: Reactions API
// GET  /api/community/posts/[id]/reactions — عدّادات التفاعلات + تفاعلاتي
// POST /api/community/posts/[id]/reactions — تبديل تفاعل إيموجي (+ إشعار صاحب المنشور)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, socialNotify, type SupabaseClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REACTIONS = ["👍", "🔥", "💡", "😂", "🎯"] as const;

async function loadCounts(client: SupabaseClient, postId: string) {
  const { data, error } = await client
    .from("community_post_reactions")
    .select("reaction, user_id")
    .eq("post_id", postId);
  if (error) throw error;
  const counts: Record<string, number> = {};
  const mine: string[] = [];
  for (const row of data ?? []) {
    counts[row.reaction] = (counts[row.reaction] ?? 0) + 1;
    mine.push(row.user_id);
  }
  return { counts, mine };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }
    const { counts, mine } = await loadCounts(auth.client, id);
    return NextResponse.json({ success: true, counts, myReactions: mine });
  } catch (e) {
    console.error("[community/reactions] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }
    const body = await req.json().catch(() => null);
    const reaction = typeof body?.reaction === "string" ? body.reaction : null;
    if (!reaction || !(REACTIONS as readonly string[]).includes(reaction)) {
      return NextResponse.json({ success: false, error: "Invalid reaction." }, { status: 400 });
    }

    // هل التفاعل موجود؟ موجود = إلغاء، مش موجود = إضافة
    const existing = await auth.client
      .from("community_post_reactions")
      .select("reaction")
      .eq("post_id", id)
      .eq("user_id", auth.user.id)
      .eq("reaction", reaction)
      .maybeSingle();

    if (existing.error) {
      console.error("[community/reactions] select error:", existing.error);
      return NextResponse.json({ success: false, error: "Failed to react." }, { status: 500 });
    }

    let added = false;
    if (existing.data) {
      const del = await auth.client
        .from("community_post_reactions")
        .delete()
        .eq("post_id", id)
        .eq("user_id", auth.user.id)
        .eq("reaction", reaction);
      if (del.error) {
        console.error("[community/reactions] delete error:", del.error);
        return NextResponse.json({ success: false, error: "Failed to react." }, { status: 500 });
      }
    } else {
      const ins = await auth.client
        .from("community_post_reactions")
        .insert({ post_id: id, user_id: auth.user.id, reaction });
      if (ins.error) {
        console.error("[community/reactions] insert error:", ins.error);
        return NextResponse.json({ success: false, error: "Failed to react." }, { status: 500 });
      }
      added = true;
    }

    const { counts, mine } = await loadCounts(auth.client, id);

    if (added) {
      const { data: postRow } = await auth.client.rpc("get_post_details", { p_post_id: id });
      const post = Array.isArray(postRow) ? postRow[0] : null;
      if (post?.author_id && post.author_id !== auth.user.id) {
        void socialNotify(
          auth.client,
          post.author_id,
          `${reaction} تفاعل جديد بمنشورك`,
          "في حد تفاعل مع منشورك على مجتمع Magicly.",
          "/community",
        );
      }
    }

    return NextResponse.json({ success: true, counts, myReactions: mine });
  } catch (e) {
    console.error("[community/reactions] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
