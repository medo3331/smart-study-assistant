/**
 * /api/chess/action — إجراءات المباراة الأونلاين الموثقة على السيرفر:
 *   - accept_draw: قبول عرض التعادل (ينهي المباراة بالاتفاق ويطبق Elo).
 *   - abort: إلغاء المباراة قبل اكتمال النقلة الأولى (بدون تأثير على الـ Rating).
 */
import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function serviceClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

type ActionType = "accept_draw" | "abort";

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) {
    return NextResponse.json({ ok: false, error: "سجّل الدخول الأول.", code: "UNAUTHENTICATED" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const gameId = typeof (body as { gameId?: unknown } | null)?.gameId === "string"
    ? (body as { gameId: string }).gameId
    : "";
  const action = (body as { action?: unknown } | null)?.action as ActionType | undefined;

  if (!gameId || (action !== "accept_draw" && action !== "abort")) {
    return NextResponse.json({ ok: false, error: "طلب غير صالح.", code: "INVALID_ACTION" }, { status: 400 });
  }

  const svc = serviceClient();
  const { data: game, error: loadErr } = await svc
    .from("chess_games")
    .select("id, white, black, status, moves")
    .eq("id", gameId)
    .single();

  if (loadErr || !game) {
    return NextResponse.json({ ok: false, error: "المباراة غير موجودة.", code: "GAME_NOT_FOUND" }, { status: 404 });
  }
  if (user.id !== game.white && user.id !== game.black) {
    return NextResponse.json({ ok: false, error: "مش لاعب في المباراة دي.", code: "NOT_PLAYER" }, { status: 403 });
  }
  if (game.status !== "active") {
    return NextResponse.json({ ok: false, error: "المباراة انتهت بالفعل.", code: "GAME_OVER" }, { status: 409 });
  }

  if (action === "abort") {
    const moveCount = Array.isArray(game.moves) ? game.moves.length : 0;
    if (moveCount >= 2) {
      return NextResponse.json({ ok: false, error: "مينفعش إلغاء المباراة بعد لعب أول نقلة لكل طرف.", code: "CANNOT_ABORT" }, { status: 409 });
    }
    const nowIso = new Date().toISOString();
    const { error: abortErr } = await svc
      .from("chess_games")
      .update({ status: "aborted", result_reason: "aborted", ended_at: nowIso, updated_at: nowIso })
      .eq("id", game.id);
    if (abortErr) {
      return NextResponse.json({ ok: false, error: "تعذر إلغاء المباراة.", code: "ABORT_FAILED" }, { status: 500 });
    }
    return NextResponse.json({ ok: true, status: "aborted" });
  }

  // قبول التعادل — عبر chess_finish_game لتطبيق Elo إن كانت مرتبة
  const { error: finErr } = await svc.rpc("chess_finish_game", {
    p_game_id: game.id,
    p_result: "draw",
    p_reason: "agreement",
  });
  if (finErr) {
    return NextResponse.json({ ok: false, error: "تعذر إنهاء المباراة بالتعادل.", code: "FINISH_FAILED" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, status: "finished", result: "draw", reason: "agreement" });
}
