/**
 * /api/chess/meta — بيانات لاعبي المباراة (الاسم + الـ Rating في الفئة) للمشاركين أو المشاهدين.
 */
import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { ChessCategory } from "@/lib/games/chess/online";

export const dynamic = "force-dynamic";

function serviceClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) {
    return NextResponse.json({ ok: false, error: "سجّل الدخول الأول." }, { status: 401 });
  }

  const gameId = new URL(req.url).searchParams.get("gameId") ?? "";
  if (!gameId) {
    return NextResponse.json({ ok: false, error: "معرّف المباراة مطلوب." }, { status: 400 });
  }

  const svc = serviceClient();
  const { data: game } = await svc
    .from("chess_games")
    .select("id, white, black, category, spectate")
    .eq("id", gameId)
    .maybeSingle();

  if (!game) {
    return NextResponse.json({ ok: false, error: "المباراة غير موجودة." }, { status: 404 });
  }
  const allowed = game.spectate || user.id === game.white || user.id === game.black;
  if (!allowed) {
    return NextResponse.json({ ok: false, error: "غير مصرح." }, { status: 403 });
  }

  const ids = [game.white, game.black];
  const category = (game.category || "blitz") as ChessCategory;
  const [profilesRes, socialRes, ratingsRes] = await Promise.all([
    svc.from("profiles").select("id, display_name").in("id", ids),
    svc.from("social_profiles").select("user_id, display_name, handle").in("user_id", ids),
    svc.from("chess_ratings").select("user_id, bullet, blitz, rapid, classical").in("user_id", ids),
  ]);

  const buildPlayer = (uid: string) => {
    const sp = (socialRes.data ?? []).find((r) => r.user_id === uid);
    const pr = (profilesRes.data ?? []).find((r) => r.id === uid);
    const rt = (ratingsRes.data ?? []).find((r) => r.user_id === uid);
    const ratingVal = rt ? rt[category] : 1200;
    return {
      name: sp?.display_name || pr?.display_name || "لاعب Magicly",
      handle: sp?.handle ?? null,
      rating: typeof ratingVal === "number" ? ratingVal : 1200,
    };
  };

  return NextResponse.json({
    ok: true,
    white: buildPlayer(game.white),
    black: buildPlayer(game.black),
  });
}
