import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { getChatUsageStatus } from "@/lib/ai/chat-usage";

/**
 * GET /api/chat/usage — حالة استخدام الشات للـ UI (server-authoritative).
 *
 * يرجّع:
 *   - النافذة المنزلقة: المستخدم/المتبقي/الحد + أول وقت متاح (resetAt UTC).
 *   - اليوم: الرسايل المقبولة + الكريدتس المستهلكة/المسترجعة + تكلفة المزوّد
 *     المعروفة + حد الإعادة اليومي (منتصف الليل UTC).
 *   - رصيد محفظة Credits الموحدة (مصدر الحقيقة — مجموع دفتر ai_credit_ledger).
 *
 * ملاحظة: إعادة اليوم تقارير فقط — لا تمس المحفظة ولا الدفتر إطلاقًا.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const { user, supabase } = await requireUser();
  if (!user) {
    return NextResponse.json({ error: { message: "مطلوب تسجيل الدخول.", code: "UNAUTHENTICATED" } }, { status: 401 });
  }

  const status = await getChatUsageStatus(supabase, user.id);

  // رصيد المحفظة الموحدة — نفس عقد /api/me/credit-status (قراءة جلسة فقط).
  let creditsBalance = 0;
  try {
    const { data } = await supabase
      .from("ai_credit_ledger")
      .select("delta")
      .eq("user_id", user.id);
    creditsBalance = (data ?? []).reduce(
      (sum: number, row: { delta?: number | string | null }) => sum + Number(row.delta ?? 0),
      0
    );
  } catch {
    // صفر = لا دليل على رصيد — الواجهة تعرض الحالة بدل إنذار كاذب.
  }

  return NextResponse.json(
    { ...status, creditsBalance },
    { headers: { "Cache-Control": "no-store" } }
  );
}
