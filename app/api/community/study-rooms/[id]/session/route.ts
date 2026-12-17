// ===========================================================================
// MAGICLY — Community C34: Room session API
// POST /api/community/study-rooms/[id]/session — بدء/إيقاف جلسة تركيز (المضيف)
// body: { action: "start" | "stop", durationMinutes?: 25 | 50 }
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
    const action = body?.action === "stop" ? "stop" : body?.action === "start" ? "start" : null;
    if (!action) {
      return NextResponse.json({ success: false, error: "Invalid action." }, { status: 400 });
    }

    if (action === "stop") {
      const { data, error } = await auth.client.rpc("stop_room_session", { p_room_id: id });
      if (error) {
        console.error("[study-rooms/session] stop RPC error:", error);
        return NextResponse.json({ success: false, error: "Failed to stop session." }, { status: 500 });
      }
      const result = data as { ok: boolean; code?: string };
      if (!result.ok) {
        return NextResponse.json({ success: false, code: result.code, error: "Rejected." }, { status: 409 });
      }
      return NextResponse.json({ success: true });
    }

    const minutes = Number(body?.durationMinutes);
    if (minutes !== 25 && minutes !== 50) {
      return NextResponse.json({ success: false, error: "الجلسة 25 أو 50 دقيقة." }, { status: 400 });
    }
    const { data, error } = await auth.client.rpc("start_room_session", {
      p_room_id: id,
      p_duration_seconds: minutes * 60,
    });
    if (error) {
      console.error("[study-rooms/session] start RPC error:", error);
      return NextResponse.json({ success: false, error: "Failed to start session." }, { status: 500 });
    }
    const result = data as { ok: boolean; code?: string };
    if (!result.ok) {
      return NextResponse.json({ success: false, code: result.code, error: "Rejected." }, { status: 409 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[study-rooms/session] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
