// ===========================================================================
// MAGICLY — C20: البحث في رسايل محادثاتي
// ---------------------------------------------------------------------------
// GET /api/messages/search?q=... — بحث نصّي في رسايل المحادثات اللي أنت عضو
// فيها (فحص العضوية بالعميل المصادق + البحث بعميل خدمي عشان يجيب النصوص
// من محادثات مشارك فيها فعلاً — RLS مش بيتجاوز هنا، التصفية يدوية بالـIDs).
// ===========================================================================

import { NextResponse } from "next/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
    if (q.length < 2) {
      return NextResponse.json({ success: true, results: [] });
    }

    // محادثاتي الفعّالة
    const { data: myRows, error: partsError } = await serverClient
      .from("conversation_participants")
      .select("conversation_id, is_archived")
      .eq("participant_id", user.id);
    if (partsError) {
      console.error("[messages/search] participants:", partsError.message);
      return NextResponse.json({ success: false, error: "Failed to load conversations." }, { status: 500 });
    }
    const convIds = (myRows ?? []).filter((r: { is_archived: boolean }) => !r.is_archived).map((r: { conversation_id: string }) => r.conversation_id);
    if (convIds.length === 0) {
      return NextResponse.json({ success: true, results: [] });
    }

    // بحث بعميل خدمي محصور بمعرّفات محادثاتي
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const { data: hits, error: searchError } = await service
      .from("messages")
      .select("id, conversation_id, sender_id, body, message_type, created_at, is_deleted")
      .in("conversation_id", convIds)
      .eq("is_deleted", false)
      .ilike("body", `%${q.replace(/[%_]/g, "")}%`)
      .order("created_at", { ascending: false })
      .limit(20);

    if (searchError) {
      console.error("[messages/search] search:", searchError.message);
      return NextResponse.json({ success: false, error: "Search failed." }, { status: 500 });
    }

    // أسماء المحادثات (من الأعضاء التانيين) + أسماء المرسلين
    const rows = (hits ?? []) as { id: string; conversation_id: string; sender_id: string; body: string; message_type: string | null; created_at: string }[];
    const convIdsHit = [...new Set(rows.map((r) => r.conversation_id))];
    const senderIds = [...new Set(rows.map((r) => r.sender_id))];
    const [partsHit, profsHit] = await Promise.all([
      convIdsHit.length
        ? service.from("conversation_participants").select("conversation_id, participant_id").in("conversation_id", convIdsHit)
        : Promise.resolve({ data: [], error: null }),
      senderIds.length
        ? service.from("social_profiles").select("user_id, display_name").in("user_id", senderIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    const profById = new Map(((profsHit.data ?? []) as { user_id: string; display_name: string | null }[]).map((p) => [p.user_id, p.display_name]));
    const titleByConv = new Map<string, string>();
    for (const p of (partsHit.data ?? []) as { conversation_id: string; participant_id: string }[]) {
      if (p.participant_id === user.id) continue;
      titleByConv.set(p.conversation_id, profById.get(p.participant_id) ?? "محادثة");
    }

    return NextResponse.json({
      success: true,
      results: rows.map((r) => ({
        id: r.id,
        conversation_id: r.conversation_id,
        conversation_title: titleByConv.get(r.conversation_id) ?? "محادثة",
        sender_name: profById.get(r.sender_id) ?? "طالب",
        mine: r.sender_id === user.id,
        body: r.body,
        message_type: r.message_type,
        created_at: r.created_at,
      })),
    });
  } catch (e) {
    console.error("[messages/search] unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
