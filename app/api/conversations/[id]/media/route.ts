// ===========================================================================
// MAGICLY — C22 — معرض ميديا المحادثة (صور / صوتيات / ملفات)
// ---------------------------------------------------------------------------
// GET /api/conversations/[id]/media — رسايل الوسائط في المحادثة (أحدث أولًا)
// ===========================================================================

import { NextResponse } from "next/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: Request,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    if (!UUID_RE.test(params.id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const { data: participant } = await serverClient
      .from("conversation_participants")
      .select("participant_id")
      .eq("conversation_id", params.id)
      .eq("participant_id", user.id)
      .maybeSingle();
    if (!participant) {
      return NextResponse.json({ success: false, error: "You are not a participant of this conversation." }, { status: 403 });
    }

    const { data: rows, error } = await serverClient
      .from("messages")
      .select("id, sender_id, body, message_type, media_url, created_at")
      .eq("conversation_id", params.id)
      .eq("is_deleted", false)
      .in("message_type", ["image", "audio", "file"])
      .not("media_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(90);
    if (error) {
      console.error("[media] GET", error);
      return NextResponse.json({ success: false, error: "Failed to load media." }, { status: 500 });
    }

    return NextResponse.json({ success: true, media: rows ?? [] });
  } catch (e) {
    console.error("[media] GET unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
