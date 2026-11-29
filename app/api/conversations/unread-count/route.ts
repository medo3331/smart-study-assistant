// ===========================================================================
// MAGICLY — C20: عدد الرسايل غير المقروءة إجمالًا (للبادج في الهيدر العام)
// GET /api/conversations/unread-count → { success, unread }
// سقف 99 — البادج بيعرض 99+ فوق كده.
// ===========================================================================

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: true, unread: 0 });
    }

    const { data: myRows, error: partsError } = await serverClient
      .from("conversation_participants")
      .select("conversation_id, is_archived, is_muted, last_read_at")
      .eq("participant_id", user.id);
    if (partsError) {
      console.error("[conversations/unread-count] participants:", partsError.message);
      return NextResponse.json({ success: true, unread: 0 });
    }

    // الكتم والأرشفة مش بيعدّوا غير المقروء (زي واتساب)
    const active = (myRows ?? []).filter((r: { is_archived: boolean; is_muted: boolean }) => !r.is_archived && !r.is_muted);
    if (active.length === 0) {
      return NextResponse.json({ success: true, unread: 0 });
    }
    const readByConv = new Map<string, string>();
    for (const r of active as { conversation_id: string; last_read_at: string | null }[]) {
      if (r.last_read_at) readByConv.set(r.conversation_id, r.last_read_at);
    }

    const { data: msgs, error: msgsError } = await serverClient
      .from("messages")
      .select("conversation_id, sender_id, created_at")
      .in("conversation_id", active.map((r: { conversation_id: string }) => r.conversation_id))
      .neq("sender_id", user.id)
      .order("created_at", { ascending: false })
      .limit(500);
    if (msgsError) {
      console.error("[conversations/unread-count] messages:", msgsError.message);
      return NextResponse.json({ success: true, unread: 0 });
    }

    let unread = 0;
    for (const m of (msgs ?? []) as { conversation_id: string; created_at: string }[]) {
      const readAt = readByConv.get(m.conversation_id);
      if (m.created_at > (readAt ?? "1970-01-01")) unread++;
      if (unread >= 99) break;
    }

    return NextResponse.json({ success: true, unread });
  } catch (e) {
    console.error("[conversations/unread-count] unexpected:", e);
    return NextResponse.json({ success: true, unread: 0 });
  }
}
