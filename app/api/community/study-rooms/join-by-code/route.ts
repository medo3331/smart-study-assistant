// ===========================================================================
// MAGICLY — Community C35: Join by invite code
// POST /api/community/study-rooms/join-by-code — انضمام بكود الغرفة
// body: { code: string }
// ===========================================================================

import { NextResponse } from "next/server";
import { getAuthedClient } from "@/lib/community/handlers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const auth = await getAuthedClient();
    if (!auth) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    const body = await req.json().catch(() => null);
    const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
    if (code.length < 4 || code.length > 12) {
      return NextResponse.json({ success: false, error: "كود غير صالح." }, { status: 400 });
    }

    const { data, error } = await auth.client.rpc("join_study_room_by_code", { p_code: code });
    if (error) {
      console.error("[study-rooms/join-code] RPC error:", error);
      return NextResponse.json({ success: false, error: "Failed to join." }, { status: 500 });
    }
    const result = data as { ok: boolean; code?: string; room_id?: string };
    if (!result.ok) {
      return NextResponse.json({ success: false, code: result.code, error: "Rejected." }, { status: 409 });
    }
    return NextResponse.json({ success: true, roomId: result.room_id });
  } catch (e) {
    console.error("[study-rooms/join-code] Unexpected:", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
