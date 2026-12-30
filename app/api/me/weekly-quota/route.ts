import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { getWeeklyQuotaStatus } from "@/lib/ai/weekly-model-quota";
import { resolveServiceTier } from "@/lib/ai/service-registry";
import { magicEditionForPlan } from "@/lib/ai/magic-editions";

/**
 * GET /api/me/weekly-quota — حالة الكوتا الأسبوعية للموديلات المجانية (للعرض في الشات).
 *
 * القراءة بـ service_role: جدولا weekly_model_quota_* عليهما RLS بلا سياسات قراءة
 * للمالك (نفس نمط credit-status مع subscription_plans). البيانات خاصة بالمستخدم
 * نفسه فقط (user_id من الجلسة) — لا تُقبل أي معرفات من العميل.
 * degraded=true عندما لا تكون الـ migration مطبّقة بعد ⇒ الواجهة تخفي الشريط.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const { user } = await requireUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const service = createServiceClient();
  let status;
  try {
    status = await getWeeklyQuotaStatus({ userId: user.id, supabase: service });
  } catch {
    return NextResponse.json({ error: "quota unavailable" }, { status: 503 });
  }
  // 🏷️ اسم ماجيك التجاري حسب الباقة — الواجهة تعرضه فقط، بلا أسماء موديلات خام.
  let editionBrand: string | null = null;
  let editionModelId: string | null = null;
  try {
    const tier = await resolveServiceTier(service, user.id);
    const ed = magicEditionForPlan(tier);
    if (ed) {
      editionBrand = ed.brand;
      editionModelId = ed.modelId;
    }
  } catch {
    editionBrand = null;
  }
  return NextResponse.json(
    { ...status, editionBrand, editionModelId },
    { headers: { "Cache-Control": "no-store" } }
  );
}
