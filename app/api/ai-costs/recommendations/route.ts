/**
 * MAGICLY — AI Cost Recommendations API (Phase 5-D)
 * ---------------------------------------------------------------------------
 * GET  /api/ai-costs/recommendations — توصيات تسعيرية مبنية على بيانات الاستخدام
 * ---------------------------------------------------------------------------
 * يقدم توصيات بناءً على تحليل بيانات ai_usage_events مثل:
 *   - أي الميزات تستخدم بكثرة (Free vs Paid)
 *   - هل هناك فرص للتبديل إلى خيارات مجانية
 *   - متوسط التكلفة لكل ميزة
 *   - توصيات لخطة تسعير المرحلة القادمة
 *---------------------------------------------------------------------------
 */
import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type Recommendation = {
  feature: string;
  current_mode: "free" | "paid";
  recommendation: "keep" | "switch_to_free" | "increase_price" | "monitor";
  reason: string;
  estimated_savings?: number; // estimated monthly savings in credits
};

type RecommendationsResponse = {
  success: boolean;
  recommendations: Recommendation[];
  generated_at: string;
};

export async function GET() {
  try {
    const supa = createServiceClient();

    // جلب البيانات ourselves
    const { data, error } = await supa.from("ai_usage_events").select(`
      feature,
      credits_reserved,
      estimated_cost_usd
    `);

    if (error) throw error;

    if (!data || data.length === 0) {
      return NextResponse.json({
        success: true,
        recommendations: [],
        message: "لا توجد بيانات كافية لتوليد التوصيات.",
      });
    }

    // احسب الإحصائيات لكل Feature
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

    // Generate recommendations
    const recommendations: Recommendation[] = [];

    for (const [feature, stat] of featureStats) {
      const isMostlyFree = stat.free / stat.total > 0.8; // أكثر من 80% مجاني
      const isMostlyPaid = stat.paid / stat.total > 0.8; // أكثر من 80% مدفوع

      if (isMostlyFree) {
        // Feature mostly used for free - consider if this is intentional or if there are paid alternatives
        recommendations.push({
          feature,
          current_mode: "free",
          recommendation: "monitor",
          reason: `${stat.free} من ${stat.total} طلب (${(stat.free / stat.total * 100).toFixed(1)}%) مجاني - راقب التكلفة`,
        });
      } else if (isMostlyPaid) {
        // Feature mostly paid - consider if price is appropriate
        recommendations.push({
          feature,
          current_mode: "paid",
          recommendation: "keep",
          reason: `${stat.paid} من ${stat.total} طلب (${(stat.paid / stat.total * 100).toFixed(1)}%) مدفوع - التسعير الحالي ملائم`,
        });
      } else {
        // Mixed usage - provide mixed recommendation
        recommendations.push({
          feature,
          current_mode: stat.free > stat.paid ? "free" : "paid",
          recommendation: stat.free > stat.paid ? "switch_to_free" : "keep",
          reason: stat.free > stat.paid
            ? `اكثرية الطلبات مجانية (${stat.free} من ${stat.total}) - فكر في الانتقال لخيارات مجانية`
            : `اكثرية الطلبات مدفوعة (${stat.paid} من ${stat.total}) - التسعير الحالي ملائم`,
        });
      }
    }

    return NextResponse.json({
      success: true,
      recommendations,
      generated_at: new Date().toISOString(),
    });
  } catch (e) {
    console.error("[ai-costs/recommendations] Error:", e);
    return NextResponse.json({ success: false, error: "تعذّر توليد التوصيات." }, { status: 500 });
  }
}
