// ===========================================================================
// MAGICLY — Community C34: Room heartbeat API
// POST /api/community/study-rooms/[id]/heartbeat — تسجيل الحضور كل ~60 ثانية
// (بيعتمد ثواني التركيز بس أثناء جلسة شغالة، وبيسجل الحضور دايمًا)
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    const seconds = Number.isFinite(body?.seconds) ? Math.floor(Number(body.seconds)) : 60;

    const { data, error } = await auth.client.rpc("study_room_heartbeat", {
      p_room_id: id,
      p_seconds: Math.max(0, Math.min(seconds, 90)),
    });
    if (error) {
      console.error("[study-rooms/heartbeat] RPC error:", error);
      return NextResponse.json({ success: false, error: "Failed." }, { status: 500 });
    }
    const result = data as { ok: boolean; code?: string; focus_added?: number };
    if (!result.ok) {
      return NextResponse.json({ success: false, code: result.code, error: "Rejected." }, { status: 409 });
    }
    return NextResponse.json({ success: true, focusAdded: result.focus_added ?? 0 });
  } catch (e) {
    console.error("[study-rooms/heartbeat] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
