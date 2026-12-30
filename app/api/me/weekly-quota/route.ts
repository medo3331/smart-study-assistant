import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { getWeeklyQuotaStatus } from "@/lib/ai/weekly-model-quota";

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
  let status;
  try {
    status = await getWeeklyQuotaStatus({ userId: user.id, supabase: createServiceClient() });
  } catch {
    return NextResponse.json({ error: "quota unavailable" }, { status: 503 });
  }
  return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
}
