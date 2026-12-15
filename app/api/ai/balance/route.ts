import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * GET /api/ai/balance — رصيد الكريدت الحالي للطالب.
 *
 * 🎛️ الغاية: تحذير قبل العملية — لو تكلفة التوليد أكبر من الرصيد،
 * الطالب يشوف التحذير قبل ما يدفع مش بعده. المصدر: نفس RPC اللي
 * الراوتر بيقرا منه (ai_credit_balance) — مصدر حقيقة واحد.
 *
 * anonymous ⇒ balance: null (الضيوف بيحاسبوا بالحد اليومي مش الكريدت).
 */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ ok: false, error: "غير مسجل", code: "UNAUTHENTICATED" }, { status: 401 });
  }
  const isAnonymous = Boolean((user as unknown as { is_anonymous?: boolean }).is_anonymous);
  if (isAnonymous) {
    return NextResponse.json({ ok: true, isAnonymous: true, balance: null });
  }

  try {
    const { data, error } = await supabase.rpc("ai_credit_balance", { p_user_id: user.id });
    if (error) {
      console.error("[ai/balance] RPC failed:", error.message);
      // degraded — بنرجّع null والعميل بيفهم إن مفيش رقم موثوق (بيخفي التحذير).
      return NextResponse.json({ ok: true, degraded: true, balance: null });
    }
    const balance = typeof data === "number" ? data : null;
    return NextResponse.json({ ok: true, balance });
  } catch (e) {
    console.error("[ai/balance] unexpected:", e);
    return NextResponse.json({ ok: true, degraded: true, balance: null });
  }
}
