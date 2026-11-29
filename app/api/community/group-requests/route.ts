// ===========================================================================
// MAGICLY — C20: بوابة إنشاء الجروبات — طلب موافقة من المشرفين
// ---------------------------------------------------------------------------
// GET  → حالتي: can_create_groups + آخر طلب لي
// POST → إرسال طلب (لو مفيش طلب pending ومش معتمد بالفعل)
// الموافقة نفسها من لوحة المشرفين (review_group_creation).
// ===========================================================================

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const { data, error } = await serverClient.rpc("my_group_creation_status");
    if (error) {
      console.error("[community/group-requests] RPC:", error.message);
      return NextResponse.json({ success: false, error: "Failed to load status." }, { status: 500 });
    }
    const status = data as { can_create_groups?: boolean; request?: { id: string; status: string; created_at: string } | null };
    return NextResponse.json({
      success: true,
      can_create_groups: status.can_create_groups === true,
      request: status.request ?? null,
    });
  } catch (e) {
    console.error("[community/group-requests] GET unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const note = typeof body?.note === "string" && body.note.trim() ? body.note.trim().slice(0, 300) : null;

    // معتمد بالفعل؟
    const { data: statusData } = await serverClient.rpc("my_group_creation_status");
    const status = statusData as { can_create_groups?: boolean; request?: { status?: string } | null };
    if (status?.can_create_groups) {
      return NextResponse.json({ success: false, error: "إنت معتمد بالفعل لإنشاء الجروبات." }, { status: 409 });
    }
    if (status?.request?.status === "pending") {
      return NextResponse.json({ success: false, error: "عندك طلب قيد المراجعة بالفعل." }, { status: 409 });
    }

    const { error } = await serverClient
      .from("group_creation_requests")
      .insert({ user_id: user.id, note });

    if (error) {
      console.error("[community/group-requests] insert:", error.message);
      return NextResponse.json({ success: false, error: "تعذّر إرسال الطلب." }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: "اتبعت طلبك للمشرفين — هتوصلك نتيجة المراجعة في الإشعارات." }, { status: 201 });
  } catch (e) {
    console.error("[community/group-requests] POST unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
