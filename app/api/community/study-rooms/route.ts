// ===========================================================================
// MAGICLY — Community C34: Study Rooms API
// GET  /api/community/study-rooms — قائمة الغرف الحية (عدّادات + جلسات شغالة)
// POST /api/community/study-rooms — إنشاء غرفة (مع فحص المحتوى)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";
import { scanCommunityText } from "@/lib/community/moderation";
import type { StudyRoomMode, StudyRoomRow } from "@/lib/community/types";

export const dynamic = "force-dynamic";

const MODES: StudyRoomMode[] = ["silent", "questions", "challenge"];
export const ROOM_CATEGORIES = ["عام", "رياضة", "فيزياء", "كيمياء", "أحياء", "لغات", "عربي", "دراسات", "قرآن", "تقنية"];

type RoomRow = {
  id: string;
  name: string;
  subject: string | null;
  category: string;
  mode: StudyRoomMode;
  room_number: number | null;
  invite_code: string | null;
  host_id: string;
  max_members: number;
  created_at: string;
};
type MemberRow = { room_id: string; user_id: string; last_seen_at: string };
type SessionRow = { room_id: string; ends_at: string };
type ProfileRow = { id: string; display_name: string | null };
type SocialRow = { user_id: string; avatar_url: string | null };

export async function GET(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const params = new URL(req.url).searchParams;
    const category = params.get("category");
    const archived = params.get("archived") === "1";

    // الأرشيف: الغرف المقفولة اللي كنت عضو فيها (سجل محفوظ)
    if (archived) {
      const { data: myMemberships } = await auth.client
        .from("study_room_members")
        .select("room_id")
        .eq("user_id", auth.user.id);
      const myRoomIds = [...new Set((myMemberships ?? []).map((m: { room_id: string }) => m.room_id))];
      if (myRoomIds.length === 0) {
        return NextResponse.json({ success: true, rooms: [] });
      }
      const { data: closedRooms } = await auth.client
        .from("study_rooms")
        .select("*")
        .in("id", myRoomIds)
        .eq("status", "closed")
        .order("created_at", { ascending: false })
        .limit(50);
      const closedIds = ((closedRooms ?? []) as RoomRow[]).map((r) => r.id);
      const membersRes = closedIds.length
        ? await auth.client.from("study_room_members").select("room_id, user_id").in("room_id", closedIds)
        : { data: [], error: null };
      const hostIds = [...new Set(((closedRooms ?? []) as RoomRow[]).map((r) => r.host_id))];
      const hostsRes = hostIds.length
        ? await auth.client.from("profiles").select("id, display_name").in("id", hostIds)
        : { data: [], error: null };
      const hostNames = new Map<string, string | null>();
      for (const h of (hostsRes.data ?? []) as ProfileRow[]) hostNames.set(h.id, h.display_name);

      const rows: StudyRoomRow[] = ((closedRooms ?? []) as RoomRow[]).map((r) => ({
        room_id: r.id,
        name: r.name,
        subject: r.subject,
        category: r.category,
        mode: r.mode,
        room_number: r.room_number,
        invite_code: r.invite_code,
        host_id: r.host_id,
        host_name: hostNames.get(r.host_id) ?? null,
        host_avatar: null,
        max_members: r.max_members,
        member_count: ((membersRes.data ?? []) as MemberRow[]).filter((m) => m.room_id === r.id).length,
        online_count: 0,
        session_ends_at: null,
        created_at: r.created_at,
      }));
      return NextResponse.json({ success: true, rooms: rows });
    }

    let query = auth.client
      .from("study_rooms")
      .select("*")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(50);
    if (category && category !== "الكل") {
      query = query.eq("category", category);
    }
    const { data: rooms, error } = await query;
    if (error) {
      console.error("[study-rooms] list error:", error);
      return NextResponse.json({ success: false, error: "Failed to load rooms." }, { status: 500 });
    }

    const roomList = (rooms ?? []) as RoomRow[];
    const roomIds = roomList.map((r) => r.id);
    const nowIso = new Date().toISOString();

    const [membersRes, sessionsRes, hostsRes, socialsRes] = await Promise.all([
      roomIds.length
        ? auth.client.from("study_room_members").select("room_id, user_id, last_seen_at").in("room_id", roomIds)
        : Promise.resolve({ data: [], error: null }),
      roomIds.length
        ? auth.client
            .from("study_room_sessions")
            .select("room_id, ends_at")
            .in("room_id", roomIds)
            .is("finished_at", null)
            .gt("ends_at", nowIso)
        : Promise.resolve({ data: [], error: null }),
      roomIds.length
        ? auth.client.from("profiles").select("id, display_name").in("id", [...new Set(roomList.map((r) => r.host_id))])
        : Promise.resolve({ data: [], error: null }),
      roomIds.length
        ? auth.client
            .from("social_profiles")
            .select("user_id, avatar_url")
            .in("user_id", [...new Set(roomList.map((r) => r.host_id))])
        : Promise.resolve({ data: [], error: null }),
    ]);

    const hostName = new Map<string, string | null>();
    const hostAvatar = new Map<string, string | null>();
    for (const h of (hostsRes.data ?? []) as ProfileRow[]) hostName.set(h.id, h.display_name);
    for (const s of (socialsRes.data ?? []) as SocialRow[]) hostAvatar.set(s.user_id, s.avatar_url);

    const rows: StudyRoomRow[] = ((rooms ?? []) as RoomRow[]).map((r) => {
      const mems = ((membersRes.data ?? []) as MemberRow[]).filter((m) => m.room_id === r.id);
      const active = ((sessionsRes.data ?? []) as SessionRow[]).find((s) => s.room_id === r.id);
      return {
        room_id: r.id,
        name: r.name,
        subject: r.subject,
        category: r.category,
        mode: r.mode,
        room_number: r.room_number,
        invite_code: r.invite_code,
        host_id: r.host_id,
        host_name: hostName.get(r.host_id) ?? null,
        host_avatar: hostAvatar.get(r.host_id) ?? null,
        max_members: r.max_members,
        member_count: mems.length,
        online_count: mems.filter((m) => Date.now() - new Date(m.last_seen_at).getTime() < 90_000).length,
        session_ends_at: active?.ends_at ?? null,
        created_at: r.created_at,
      };
    });

    return NextResponse.json({ success: true, rooms: rows });
  } catch (e) {
    console.error("[study-rooms] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const body = await req.json().catch(() => null);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
    const category = typeof body?.category === "string" && ROOM_CATEGORIES.includes(body.category) ? body.category : "عام";
    const mode: StudyRoomMode = MODES.includes(body?.mode) ? body.mode : "silent";
    const maxMembers = Number.isInteger(body?.maxMembers) ? body.maxMembers : 20;

    if (name.length < 1 || name.length > 60) {
      return NextResponse.json({ success: false, error: "اسم الغرفة لازم يكون من 1 لـ 60 حرف." }, { status: 400 });
    }
    if (subject.length > 40) {
      return NextResponse.json({ success: false, error: "المادة حتى 40 حرف." }, { status: 400 });
    }
    if (maxMembers < 2 || maxMembers > 50) {
      return NextResponse.json({ success: false, error: "عدد الأعضاء من 2 لـ 50." }, { status: 400 });
    }

    // 🛡️ فحص المحتوى (fail-open زي باقي المجتمع)
    for (const text of [name, subject].filter(Boolean)) {
      const { data: hasBlocked } = await auth.client.rpc("community_text_has_blocked_word", { p_text: text });
      if (!hasBlocked) continue;
      return NextResponse.json({ success: false, code: "content_blocked", error: "الاسم فيه عبارة مخالفة لقواعد المجتمع." }, { status: 409 });
    }
    const scan = await scanCommunityText(name);
    if (scan.violation) {
      return NextResponse.json({ success: false, code: "content_blocked", error: "Rejected." }, { status: 409 });
    }

    const { data, error } = await auth.client
      .from("study_rooms")
      .insert({
        name,
        subject: subject || null,
        category,
        mode,
        host_id: auth.user.id,
        max_members: maxMembers,
      })
      .select("id")
      .single();
    if (error || !data) {
      console.error("[study-rooms] create error:", error);
      return NextResponse.json({ success: false, error: "Failed to create room." }, { status: 500 });
    }

    // صاحب الغرفة عضو فيها تلقائيًا
    await auth.client.from("study_room_members").insert({ room_id: data.id, user_id: auth.user.id });

    return NextResponse.json({ success: true, roomId: data.id });
  } catch (e) {
    console.error("[study-rooms] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
