/**
 * MAGICLY — AI Cost Analysis API (Phase 5-D)
 * ---------------------------------------------------------------------------
 * GET  /api/ai-costs/analysis — تحليل التكلفة بناءً على بيانات الاستخدام المتراكمة
 * ---------------------------------------------------------------------------
 * يعرض:
 *   - إجمالي الطلبات حسب الميزة
 *   - متوسط التكلفة لكل طلب
 *   - توزيع الكريدت (ال gratuit vs paid)
 *   - التوصيات التسعيرية المقترحة
 *---------------------------------------------------------------------------
 */
import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type CostStats = {
  feature: string;
  total_requests: number;
  total_credits_reserved: number;
  free_requests: number; // credits_reserved = 0
  paid_requests: number; // credits_reserved > 0
  avg_credits_per_request: number;
  avg_cost_usd_per_request: number;
};

export async function GET() {
  try {
    const supa = createServiceClient();

    // جلب كل الأحداث مع الأعمدة الجديدة للتكلفة
    const { data, error } = await supa.from("ai_usage_events").select(`
      feature,
      credits_reserved,
      tts_chars,
      stt_seconds,
      image_mode,
      cache_hit,
      estimated_cost_usd,
      refund
    `);

    if (error) throw error;

    if (!data || data.length === 0) {
      return NextResponse.json({
        success: true,
        stats: null,
        message: "لا توجد بيانات استخدام بعد — ابدأ باستخدام الميزات لتراكم البيانات.",
      });
    }

    // احسب الإحصائيات
    const featureStats = new Map<string, {
      total: number;
      free: number;
      paid: number;
      totalCredits: number;
      totalCost: number;
    }>();

    for (const row of data) {
      const feature = row.feature;
      if (!featureStats.has(feature)) {
        featureStats.set(feature, { total: 0, free: 0, paid: 0, totalCredits: 0, totalCost: 0 });
      }
      const stat = featureStats.get(feature)!;
      stat.total++;
      stat.totalCredits += Number(row.credits_reserved ?? 0);
      stat.totalCost += Number(row.estimated_cost_usd ?? 0);

      if (Number(row.credits_reserved ?? 0) === 0) {
        stat.free++;
      } else {
        stat.paid++;
      }
    }

    //حول الخرائط إلى مصفوفة وأضف المتوسطات
    const statsArray = Array.from(featureStats.entries()).map(([feature, stat]) => ({
      feature,
      total_requests: stat.total,
      total_credits_reserved: stat.totalCredits,
      free_requests: stat.free,
      paid_requests: stat.paid,
      avg_credits_per_request: stat.total > 0 ? stat.totalCredits / stat.total : 0,
      avg_cost_usd_per_request: stat.total > 0 ? stat.totalCost / stat.total : 0,
    }));

    // Sort by total requests descending
    statsArray.sort((a, b) => b.total_requests - a.total_requests);

    return NextResponse.json({
      success: true,
      stats: statsArray,
      total_events: data.length,
      generated_at: new Date().toISOString(),
    });
  } catch (e) {
    console.error("[ai-costs/analysis] Error:", e);
    return NextResponse.json({ success: false, error: "تعذّر تحليل البيانات." }, { status: 500 });
  }
}
