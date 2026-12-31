import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { getChatUsageStatus } from "@/lib/ai/chat-usage";
import { resolveServiceTier } from "@/lib/ai/service-registry";
import { magicEditionForPlan } from "@/lib/ai/magic-editions";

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

  // 💾 حالة تخزين مساحة العمل (files stage='ready') — للعرض في واجهة الرصيد.
  //    الفيديو له حصة منفصلة (TIER_VIDEO_TOTAL_BYTES) — هنا الإجمالي للعرض.
  let storage: { usedBytes: number; capBytes: number } | null = null;
  try {
    const { getWorkspaceStorageStatus } = await import("@/lib/files/storage-quota");
    storage = await getWorkspaceStorageStatus(supabase, user.id);
  } catch {
    // null = الواجهة بتخفي سطر التخزين بدل إنذار كاذب.
  }

  // 🎭 إصدار ماجيك النشط حسب باقة المستخدم — يُعرض في هيدر الشات (V1.1/V2.2).
  let edition: { id: string; title: string; version: string; brand: string } | null = null;
  try {
    const tier = await resolveServiceTier(supabase, user.id);
    const ed = magicEditionForPlan(tier);
    if (ed) edition = { id: ed.id, title: ed.title, version: ed.version, brand: ed.brand };
  } catch {
    edition = null;
  }

  return NextResponse.json(
    { ...status, creditsBalance, storage, edition },
    { headers: { "Cache-Control": "no-store" } }
  );
}
