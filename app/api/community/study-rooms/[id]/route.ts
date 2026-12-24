// ===========================================================================
// MAGICLY — Community C34: Study Room state API
// GET    /api/community/study-rooms/[id] — حالة الغرفة (أعضاء + جلسة + شات جاهز)
// DELETE /api/community/study-rooms/[id] — إغلاق الغرفة (المضيف فقط)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";
import type { StudyRoomMemberRow, StudyRoomState } from "@/lib/community/types";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MemberRow = {
  user_id: string;
  last_seen_at: string;
  focus_seconds: number;
  completed_sessions: number;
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

    // أي عضو ينهي الجلسات المنتهية طبيعيًا (احتساب المكتملين)
    await auth.client.rpc("finalize_room_sessions", { p_room_id: id });

    const { data: room, error } = await auth.client.from("study_rooms").select("*").eq("id", id).maybeSingle();
    if (error || !room) {
      return NextResponse.json({ success: false, error: "Room not found." }, { status: 404 });
    }

    const [membersRes, sessionRes, hostRes] = await Promise.all([
      auth.client.from("study_room_members").select("*").eq("room_id", id).order("joined_at"),
      auth.client
        .from("study_room_sessions")
        .select("id, ends_at, duration_seconds")
        .eq("room_id", id)
        .is("finished_at", null)
        .gt("ends_at", new Date().toISOString())
        .order("started_at", { ascending: false })
        .limit(1),
      auth.client.from("profiles").select("id, display_name").eq("id", room.host_id).maybeSingle(),
    ]);

    const memberIds = (membersRes.data ?? []).map((m: MemberRow) => m.user_id);
    const [profilesRes, socialsRes] = await Promise.all([
      memberIds.length
        ? auth.client.from("profiles").select("id, display_name").in("id", memberIds)
        : Promise.resolve({ data: [], error: null }),
      memberIds.length
        ? auth.client.from("social_profiles").select("user_id, avatar_url").in("user_id", memberIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const profileName = new Map<string, string | null>();
    const avatar = new Map<string, string | null>();
    for (const p of (profilesRes.data ?? []) as ProfileRow[]) profileName.set(p.id, p.display_name);
    for (const s of (socialsRes.data ?? []) as SocialRow[]) avatar.set(s.user_id, s.avatar_url);

    const members: StudyRoomMemberRow[] = ((membersRes.data ?? []) as MemberRow[]).map((m) => ({
      user_id: m.user_id,
      display_name: profileName.get(m.user_id) ?? null,
      avatar_url: avatar.get(m.user_id) ?? null,
      is_host: m.user_id === room.host_id,
      online: Date.now() - new Date(m.last_seen_at).getTime() < 90_000,
      focus_minutes: Math.floor((m.focus_seconds ?? 0) / 60),
      completed_sessions: m.completed_sessions ?? 0,
    }));
    // المتصلين الأول، ثم الأكثر تركيزًا
    members.sort((a, b) => Number(b.online) - Number(a.online) || b.focus_minutes - a.focus_minutes);

    const activeSession = (sessionRes.data ?? [])[0] ?? null;
    const host = (hostRes.data ?? null) as { display_name?: string | null } | null;

    const state: StudyRoomState = {
      room: {
        room_id: room.id,
        name: room.name,
        subject: room.subject,
        category: room.category,
        mode: room.mode,
        room_number: room.room_number,
        invite_code: room.invite_code,
        host_id: room.host_id,
        host_name: host?.display_name ?? null,
        max_members: room.max_members,
        status: room.status,
        created_at: room.created_at,
      },
      members,
      online_count: members.filter((m) => m.online).length,
      session: activeSession
        ? { id: activeSession.id, ends_at: activeSession.ends_at, duration_seconds: activeSession.duration_seconds }
        : null,
      is_member: members.some((m) => m.user_id === auth.user.id),
    };

    return NextResponse.json({ success: true, state });
  } catch (e) {
    console.error("[study-rooms/state] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }
    const { data: room } = await auth.client.from("study_rooms").select("host_id").eq("id", id).maybeSingle();
    if (!room) {
      return NextResponse.json({ success: false, error: "Room not found." }, { status: 404 });
    }
    if (room.host_id !== auth.user.id) {
      return NextResponse.json({ success: false, error: "Host only." }, { status: 403 });
    }
    const { error } = await auth.client
      .from("study_rooms")
      .update({ status: "closed", closed_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      console.error("[study-rooms/close] error:", error);
      return NextResponse.json({ success: false, error: "Failed to close room." }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[study-rooms/close] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
