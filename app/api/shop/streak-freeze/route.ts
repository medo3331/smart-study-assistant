// ===========================================================================
// MAGICLY — C28 — تجميد السلسلة (Streak Freeze) — الشراء والقراءة
// ---------------------------------------------------------------------------
// GET  /api/shop/streak-freeze — { freezes, xp }
// POST /api/shop/streak-freeze — شراء تجميد بـ 200 XP (سقف 2) عبر
//        _streak_freeze_buy (SECURITY DEFINER — فشل مغلق على الأنونيموس).
// التجميد بيتصرف تلقائيًا في _streak_apply لو الطالب غاب يوم واحد.
// ===========================================================================

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("success");
  if (authError) return authError;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("xp, streak_freezes")
      .eq("id", user.id)
      .maybeSingle();
    if (error) throw error;
    const row = (data ?? {}) as { xp?: number; streak_freezes?: number };
    return NextResponse.json({
      success: true,
      freezes: row.streak_freezes ?? 0,
      xp: row.xp ?? 0,
      cap: 2,
      price: 200,
    });
  } catch (e) {
    console.error("[shop/streak-freeze] GET:", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: false, error: "تعذّر تحميل حالة التجميد." }, { status: 500 });
  }
}

export async function POST() {
  const { user, supabase, response: authError } = await requireUser("success");
  if (authError) return authError;
  try {
    if (user.is_anonymous) {
      return NextResponse.json({ success: false, error: "الشراء للحسابات المسجلة فقط." }, { status: 403 });
    }
    const { data, error } = await supabase.rpc("_streak_freeze_buy");
    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("cap reached")) {
        return NextResponse.json({ success: false, error: "معاك الحد الأقصى من التجميد (2) — استنى تستهلك واحد الأول." }, { status: 409 });
      }
      if (msg.includes("need 200 xp")) {
        return NextResponse.json({ success: false, error: "محتاج 200 XP على الأقل — أكمل مهام النهاردة الأول." }, { status: 409 });
      }
      console.error("[shop/streak-freeze] RPC:", msg);
      return NextResponse.json({ success: false, error: "فشل الشراء — حاول تاني." }, { status: 500 });
    }
    const row = Array.isArray(data) ? (data[0] as { new_xp: number; freezes: number }) : (data as { new_xp: number; freezes: number });
    return NextResponse.json({ success: true, freezes: row.freezes, xp: row.new_xp });
  } catch (e) {
    console.error("[shop/streak-freeze] POST:", e instanceof Error ? e.message : e);
    return NextResponse.json({ success: false, error: "خطأ غير متوقع." }, { status: 500 });
  }
}
