// ===========================================================================
// MAGICLY — Community C34: Room chat API
// GET  /api/community/study-rooms/[id]/messages?after=ISO — رسائل الغرفة
// POST /api/community/study-rooms/[id]/messages — إرسال رسالة (عضو فقط + فحص محتوى)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";
import { scanCommunityText } from "@/lib/community/moderation";
import type { StudyRoomMessageRow } from "@/lib/community/types";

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

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }
    const after = new URL(req.url).searchParams.get("after");

    let query = auth.client
      .from("study_room_messages")
      .select("*")
      .eq("room_id", id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (after && !Number.isNaN(Date.parse(after))) {
      query = query.gt("created_at", after);
    }
    const { data, error } = await query;
    if (error) {
      console.error("[study-rooms/messages] error:", error);
      return NextResponse.json({ success: false, error: "Failed to load messages." }, { status: 500 });
    }

    const rows = (data ?? []) as MsgRow[];
    const authorIds = [...new Set(rows.map((m) => m.author_id))];
    const [profilesRes, socialsRes] = await Promise.all([
      authorIds.length
        ? auth.client.from("profiles").select("id, display_name").in("id", authorIds)
        : Promise.resolve({ data: [], error: null }),
      authorIds.length
        ? auth.client.from("social_profiles").select("user_id, avatar_url").in("user_id", authorIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    const names = new Map<string, string | null>();
    const avatars = new Map<string, string | null>();
    for (const p of (profilesRes.data ?? []) as ProfileRow[]) names.set(p.id, p.display_name);
    for (const s of (socialsRes.data ?? []) as SocialRow[]) avatars.set(s.user_id, s.avatar_url);

    const messages: StudyRoomMessageRow[] = rows
      .map((m) => ({
        message_id: m.id,
        body: m.body,
        created_at: m.created_at,
        author_id: m.author_id,
        author_name: names.get(m.author_id) ?? null,
        author_avatar: avatars.get(m.author_id) ?? null,
        media_kind: (m.media_kind as StudyRoomMessageRow["media_kind"]) ?? null,
        media_url: m.media_url ?? null,
        media_name: m.media_name ?? null,
        media_size: m.media_size === null ? null : Number(m.media_size),
        media_duration: m.media_duration ?? null,
      }))
      .reverse(); // الأقدم الأول للعرض

    return NextResponse.json({ success: true, messages });
  } catch (e) {
    console.error("[study-rooms/messages] Unexpected:", e);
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
    const text = typeof body?.body === "string" ? body.body.trim() : "";

    // 🔒 فحص التقييد (C38) — ممنوع الرسالة لو التقييد شغال
    const { data: restriction } = await auth.client.rpc("check_room_restriction", { p_user_id: auth.user.id });
    const r = restriction as { allowed?: boolean; until?: string } | null;
    if (r && r.allowed === false) {
      return NextResponse.json(
        { success: false, code: "restricted", until: r.until, error: "🔒 حسابك مقيد 24 ساعة في الغرف بسبب تكرار المخالفة." },
        { status: 403 },
      );
    }

    const mediaKind = typeof body?.mediaKind === "string" && ["image", "audio", "file", "video"].includes(body.mediaKind) ? body.mediaKind : null;
    const mediaUrl = typeof body?.mediaUrl === "string" && body.mediaUrl.length < 1000 ? body.mediaUrl : null;
    const mediaName = typeof body?.mediaName === "string" ? body.mediaName.slice(0, 120) : null;
    const mediaSize = Number.isFinite(body?.mediaSize) ? Math.max(0, Math.floor(Number(body.mediaSize))) : null;
    const mediaDuration = Number.isFinite(body?.mediaDuration) ? Math.max(0, Math.floor(Number(body.mediaDuration))) : null;

    if (text.length > 500) {
      return NextResponse.json({ success: false, error: "الرسالة حتى 500 حرف." }, { status: 400 });
    }
    if (!text && !mediaUrl) {
      return NextResponse.json({ success: false, error: "اكتب رسالة أو أرفق وسائط." }, { status: 400 });
    }
    // الوسائط لازم تكون مرفوعة من الغرفة دي نفسها (مش من شات تاني)
    if (mediaUrl && (!mediaKind || !mediaUrl.includes(`/rooms/${id}/`))) {
      return NextResponse.json({ success: false, error: "رابط الوسائط غير صالح." }, { status: 400 });
    }

    // 🛡️ فحص المحتوى + نظام التحذير/التقييد (C38)
    if (text) {
      const { data: hasBlockedWord } = await auth.client.rpc("community_text_has_blocked_word", { p_text: text });
      const scan = hasBlockedWord === true ? { violation: true as const, category: "blocked_word" } : await scanCommunityText(text);
      if (scan.violation) {
        const { data: violation } = await auth.client.rpc("register_room_violation", {
          p_user_id: auth.user.id,
          p_category: scan.category ?? "ai_unsafe",
        });
        const v = violation as { action?: string; until?: string } | null;
        const msg =
          v?.action === "warning"
            ? "⚠️ تحذير: رسالتك فيها مخالفة لقواعد المجتمع. لو كررت المخالفة هيتقييد حسابك 24 ساعة في الغرف."
            : "🔒 اتقييدك 24 ساعة في الغرف بسبب تكرار المخالفة.";
        return NextResponse.json({ success: false, code: "content_blocked", violation: v?.action, until: v?.until, error: msg }, { status: 409 });
      }
    }

    const { error } = await auth.client.from("study_room_messages").insert({
      room_id: id,
      author_id: auth.user.id,
      body: text,
      media_kind: mediaUrl ? mediaKind : null,
      media_url: mediaUrl,
      media_name: mediaName,
      media_size: mediaSize,
      media_duration: mediaDuration,
    });
    if (error) {
      // RLS يرفض لو مش عضو أو الغرفة مقفولة
      console.error("[study-rooms/messages] insert error:", error);
      return NextResponse.json({ success: false, error: "Failed to send." }, { status: 403 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[study-rooms/messages] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
