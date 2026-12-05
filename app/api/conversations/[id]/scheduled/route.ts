// ===========================================================================
// MAGICLY — C22 — الرسائل المجدولة بتاعتي
// ---------------------------------------------------------------------------
// GET    /api/conversations/[id]/scheduled — رسايلي المجدولة في المحادثة دي
// DELETE /api/conversations/[id]/scheduled — إلغاء رسالة مجدولة { message_id }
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

    const { data: rows, error } = await serverClient
      .from("messages")
      .select("id, body, message_type, media_url, created_at, scheduled_at")
      .eq("conversation_id", params.id)
      .eq("sender_id", user.id)
      .not("scheduled_at", "is", null)
      .eq("is_deleted", false)
      .order("scheduled_at", { ascending: true })
      .limit(30);
    if (error) {
      console.error("[scheduled] GET", error);
      return NextResponse.json({ success: false, error: "Failed to load scheduled messages." }, { status: 500 });
    }

    return NextResponse.json({ success: true, scheduled: rows ?? [] });
  } catch (e) {
    console.error("[scheduled] GET unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const messageId = typeof body?.message_id === "string" ? body.message_id : "";
    if (!UUID_RE.test(params.id) || !UUID_RE.test(messageId)) {
      return NextResponse.json({ success: false, error: "Invalid ids." }, { status: 400 });
    }

    // حذف نهائي لرسالتي المجدولة (لسه محدش شافها) — RLS: sender_id = auth.uid()
    const { error: delError } = await serverClient
      .from("messages")
      .delete()
      .eq("id", messageId)
      .eq("conversation_id", params.id)
      .eq("sender_id", user.id)
      .not("scheduled_at", "is", null);
    if (delError) {
      console.error("[scheduled] DELETE", delError);
      return NextResponse.json({ success: false, error: "تعذّر إلغاء الرسالة المجدولة." }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[scheduled] DELETE unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
