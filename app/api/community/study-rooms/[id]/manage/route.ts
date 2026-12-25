// ===========================================================================
// MAGICLY — Community C37: Room management API (host powers)
// GET  /api/community/study-rooms/[id]/manage — قائمة المحظورين (المضيف)
// POST /api/community/study-rooms/[id]/manage — kick | unban | add-member | settings
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient, type SupabaseClient } from "@/lib/community/handlers";
import { scanCommunityText } from "@/lib/community/moderation";
import type { StudyRoomMode } from "@/lib/community/types";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES: StudyRoomMode[] = ["silent", "questions", "challenge"];
const CATEGORIES = ["عام", "رياضة", "فيزياء", "كيمياء", "أحياء", "لغات", "عربي", "دراسات", "قرآن", "تقنية"];

type ProfileRow = { id: string; display_name: string | null; public_user_code: string | null };
type SocialRow = { user_id: string; avatar_url: string | null };
type BanRow = { user_id: string; banned_at: string };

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
    const { data: room } = await auth.client.from("study_rooms").select("host_id").eq("id", id).maybeSingle();
    if (!room) {
      return NextResponse.json({ success: false, error: "Room not found." }, { status: 404 });
    }
    if (room.host_id !== auth.user.id) {
      return NextResponse.json({ success: false, error: "Host only." }, { status: 403 });
    }

    const { data: bans, error } = await auth.client
      .from("study_room_bans")
      .select("user_id, banned_at")
      .eq("room_id", id)
      .order("banned_at", { ascending: false });
    if (error) {
      console.error("[study-rooms/manage] bans error:", error);
      return NextResponse.json({ success: false, error: "Failed to load bans." }, { status: 500 });
    }

    const ids = ((bans ?? []) as BanRow[]).map((b) => b.user_id);
    const [profilesRes, socialsRes] = await Promise.all([
      ids.length ? auth.client.from("profiles").select("id, display_name, public_user_code").in("id", ids) : Promise.resolve({ data: [], error: null }),
      ids.length ? auth.client.from("social_profiles").select("user_id, avatar_url").in("user_id", ids) : Promise.resolve({ data: [], error: null }),
    ]);
    const names = new Map<string, { name: string | null; code: string | null; avatar: string | null }>();
    for (const p of (profilesRes.data ?? []) as ProfileRow[]) names.set(p.id, { name: p.display_name, code: p.public_user_code, avatar: null });
    for (const s of (socialsRes.data ?? []) as SocialRow[]) {
      const cur = names.get(s.user_id);
      if (cur) cur.avatar = s.avatar_url;
    }

    return NextResponse.json({
      success: true,
      bans: ((bans ?? []) as BanRow[]).map((b) => ({
        user_id: b.user_id,
        banned_at: b.banned_at,
        display_name: names.get(b.user_id)?.name ?? "طالب",
        public_user_code: names.get(b.user_id)?.code ?? null,
        avatar_url: names.get(b.user_id)?.avatar ?? null,
      })),
    });
  } catch (e) {
    console.error("[study-rooms/manage] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

async function runRpc(client: SupabaseClient, name: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    console.error(`[study-rooms/manage] ${name} RPC error:`, error);
    return null;
  }
  return data as { ok: boolean; code?: string; user_id?: string };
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
    const action = typeof body?.action === "string" ? body.action : null;

    if (action === "kick" || action === "unban") {
      const userId = typeof body?.userId === "string" && UUID_RE.test(body.userId) ? body.userId : null;
      if (!userId) {
        return NextResponse.json({ success: false, error: "Invalid userId." }, { status: 400 });
      }
      const result = await runRpc(
        auth.client,
        action === "kick" ? "kick_room_member" : "unban_room_member",
        action === "kick" ? { p_room_id: id, p_user_id: userId } : { p_room_id: id, p_user_id: userId },
      );
      if (!result?.ok) {
        return NextResponse.json({ success: false, code: result?.code, error: "Rejected." }, { status: 409 });
      }
      return NextResponse.json({ success: true });
    }

    if (action === "add-member") {
      const userCode = typeof body?.userCode === "string" ? body.userCode.trim().toUpperCase() : "";
      if (!/^MAG-[A-Z0-9]{3}-[A-Z0-9]{4}$/.test(userCode)) {
        return NextResponse.json({ success: false, error: "الكود لازم بصيغة MAG-XXX-XXXX." }, { status: 400 });
      }
      const result = await runRpc(auth.client, "add_room_member_by_code", { p_room_id: id, p_user_code: userCode });
      if (!result?.ok) {
        return NextResponse.json({ success: false, code: result?.code, error: "Rejected." }, { status: 409 });
      }
      return NextResponse.json({ success: true, userId: result.user_id });
    }

    if (action === "settings") {
      const s = body?.settings ?? {};
      const name = typeof s.name === "string" ? s.name.trim() : "";
      const subject = typeof s.subject === "string" ? s.subject.trim() : "";
      const category = CATEGORIES.includes(s?.category) ? s.category : "عام";
      const mode = MODES.includes(s?.mode) ? s.mode : "silent";
      const maxMembers = Number.isInteger(s?.maxMembers) ? s.maxMembers : 20;
      if (name.length < 1 || name.length > 60) {
        return NextResponse.json({ success: false, error: "الاسم من 1 لـ 60 حرف." }, { status: 400 });
      }
      if (subject.length > 40) {
        return NextResponse.json({ success: false, error: "المادة حتى 40 حرف." }, { status: 400 });
      }
      if (maxMembers < 2 || maxMembers > 50) {
        return NextResponse.json({ success: false, error: "السعة من 2 لـ 50." }, { status: 400 });
      }
      const scan = await scanCommunityText(name);
      if (scan.violation) {
        return NextResponse.json({ success: false, code: "content_blocked", error: "Rejected." }, { status: 409 });
      }
      const result = await runRpc(auth.client, "update_room_settings", {
        p_room_id: id,
        p_name: name,
        p_subject: subject,
        p_category: category,
        p_mode: mode,
        p_max_members: maxMembers,
      });
      if (!result?.ok) {
        return NextResponse.json({ success: false, code: result?.code, error: "Rejected." }, { status: 409 });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
  } catch (e) {
    console.error("[study-rooms/manage] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
