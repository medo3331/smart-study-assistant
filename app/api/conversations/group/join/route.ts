// ===========================================================================
// MAGICLY — C21: الانضمام لجروب مذاكرة بكود الدعوة
// POST /api/conversations/group/join  { code }
// ---------------------------------------------------------------------------
// - الكود بيرجّع الجروب الفعّال الوحيد المطابق
// - لو أنت عضو بالفعل → بنفتحلك المحادثة برضه (مش خطأ)
// - الانضمام بيدخل صف عضويتك بنفسك — سياسة RLS بتسمح (participant_id = auth.uid())
// ===========================================================================

import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9]{4,8}$/.test(code)) {
      return NextResponse.json({ success: false, error: "الكود غير صالح — مثال: X7K2P9." }, { status: 400 });
    }

    const { data: group } = await serverClient
      .from("conversations")
      .select("id, group_name, status")
      .eq("group_code", code)
      .eq("is_group", true)
      .eq("status", "active")
      .maybeSingle();

    if (!group) {
      return NextResponse.json({ success: false, error: "مفيش جروب بالكود ده — اتأكد من الكود مع صاحب الجروب." }, { status: 404 });
    }

    // عضو بالفعل؟
    const { data: existing } = await serverClient
      .from("conversation_participants")
      .select("participant_id")
      .eq("conversation_id", group.id)
      .eq("participant_id", user.id)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ success: true, conversation_id: group.id, already_member: true });
    }

    const { error: insertError } = await serverClient
      .from("conversation_participants")
      .insert({
        conversation_id: group.id,
        participant_id: user.id,
        role: "member",
      });

    if (insertError) {
      console.error("[group/join] insert:", insertError.message);
      return NextResponse.json({ success: false, error: "تعذّر الانضمام للجروب." }, { status: 500 });
    }

    return NextResponse.json({ success: true, conversation_id: group.id, group_name: group.group_name });
  } catch (e) {
    console.error("[group/join] unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
