// ===========================================================================
// MAGICLY — Community C37: Room files gallery API
// GET /api/community/study-rooms/[id]/files — كل الصور/الصوت/الملفات المرسلة
// (سجل محفوظ للغرفة حتى بعد قفلها — للأعضاء)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MsgRow = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
  media_kind: string | null;
  media_url: string | null;
  media_name: string | null;
  media_size: number | string | null;
  media_duration: number | null;
};
type ProfileRow = { id: string; display_name: string | null };
type SocialRow = { user_id: string; avatar_url: string | null };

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

    const { data: rows, error } = await auth.client
      .from("study_room_messages")
      .select("id, author_id, body, created_at, media_kind, media_url, media_name, media_size, media_duration")
      .eq("room_id", id)
      .not("media_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      console.error("[study-rooms/files] error:", error);
      return NextResponse.json({ success: false, error: "Failed to load files." }, { status: 500 });
    }

    const msgRows = (rows ?? []) as MsgRow[];
    const authorIds = [...new Set(msgRows.map((m) => m.author_id))];
    const [profilesRes, socialsRes] = await Promise.all([
      authorIds.length ? auth.client.from("profiles").select("id, display_name").in("id", authorIds) : Promise.resolve({ data: [], error: null }),
      authorIds.length ? auth.client.from("social_profiles").select("user_id, avatar_url").in("user_id", authorIds) : Promise.resolve({ data: [], error: null }),
    ]);
    const names = new Map<string, string | null>();
    for (const p of (profilesRes.data ?? []) as ProfileRow[]) names.set(p.id, p.display_name);

    return NextResponse.json({
      success: true,
      files: msgRows.map((m) => ({
        message_id: m.id,
        kind: m.media_kind,
        url: m.media_url,
        name: m.media_name,
        size: m.media_size === null ? null : Number(m.media_size),
        duration: m.media_duration,
        caption: m.body || null,
        created_at: m.created_at,
        author_id: m.author_id,
        author_name: names.get(m.author_id) ?? "طالب",
      })),
    });
  } catch (e) {
    console.error("[study-rooms/files] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
