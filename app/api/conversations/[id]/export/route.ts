// ===========================================================================
// MAGICLY — C22 — تصدير المحادثة كملف نصي
// ---------------------------------------------------------------------------
// GET /api/conversations/[id]/export — transcript نصّي (UTF-8) للمحادثة
// لعضو المشارك فقط، بحد 1000 رسالة.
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

    const { data: conv } = await serverClient
      .from("conversations")
      .select("title, is_group, group_name, created_at")
      .eq("id", params.id)
      .maybeSingle();
    if (!conv) {
      return NextResponse.json({ success: false, error: "Conversation not found." }, { status: 404 });
    }

    const [msgsRes, partsRes] = await Promise.all([
      serverClient
        .from("messages")
        .select("sender_id, body, message_type, media_url, is_deleted, edited_at, created_at, scheduled_at")
        .eq("conversation_id", params.id)
        .or(`scheduled_at.is.null,scheduled_at.lte.${new Date().toISOString()}`)
        .order("created_at", { ascending: true })
        .limit(1000),
      serverClient
        .from("conversation_participants")
        .select("participant_id")
        .eq("conversation_id", params.id),
    ]);

    const ids = [...new Set((partsRes.data ?? []).map((p: { participant_id: string }) => p.participant_id))];
    const { data: profs } = ids.length > 0
      ? await serverClient.from("social_profiles").select("user_id, display_name").in("user_id", ids)
      : { data: [] };
    const nameById = new Map(((profs ?? []) as { user_id: string; display_name: string | null }[]).map((p) => [p.user_id, p.display_name ?? "طالب"]));

    const lines: string[] = [];
    lines.push(`تصدير محادثة — Magicly`);
    lines.push(`العنوان: ${conv.is_group ? (conv.group_name ?? conv.title) : conv.title}`);
    lines.push(`التاريخ: ${new Date().toLocaleString("ar-EG", { dateStyle: "full", timeStyle: "short" })}`);
    lines.push(`عدد الرسايل: ${(msgsRes.data ?? []).length}`);
    lines.push("─".repeat(40));
    lines.push("");

    for (const m of (msgsRes.data ?? []) as {
      sender_id: string; body: string; message_type: string | null; media_url: string | null;
      is_deleted: boolean; edited_at: string | null; created_at: string;
    }[]) {
      const who = nameById.get(m.sender_id) ?? "طالب";
      const when = new Date(m.created_at).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });
      const what = m.is_deleted
        ? "(رسالة محذوفة)"
        : m.message_type === "image" ? `🖼️ صورة ${m.body && m.body !== " " ? `— ${m.body}` : ""}`
        : m.message_type === "audio" ? "🎙️ رسالة صوتية"
        : m.message_type === "file" ? `📎 مرفق: ${m.media_url ?? ""}`
        : m.body;
      lines.push(`[${when}] ${who}${m.edited_at ? " (معدّلة)" : ""}:`);
      lines.push(what);
      lines.push("");
    }

    const fileName = `magicly-chat-${params.id.slice(0, 8)}.txt`;
    return new NextResponse("\uFEFF" + lines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("[export] unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
