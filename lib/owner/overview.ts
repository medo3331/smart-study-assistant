import { pgQuery, isPgConfigured } from "@/lib/admin/pg";
import { getPlatformOverview, type PlatformOverview } from "@/lib/admin/overview";

/**
 * 📊 أرقام نظرة Owner العامة — تجميع من مصادر موجودة (Phase 0 Audit):
 * - الاشتراكات والخطط: getPlatformOverview (نفس منطق /admin/analytics).
 * - نشاط AI: ai_usage_events (24h/7d/30d + أكثر Features استخدامًا).
 * - ملاحظة صريحة: مفيش login tracking لحد Phase 2 — عدد "النشطين" هنا
 *   نشط AI فقط، ومكتوب في الواجهة بالاسم الدقيق.
 */

export interface OwnerFeatureUsage {
  feature: string;
  ops: number;
  failed: number;
  users: number;
}

export interface OwnerOverview {
  platform: PlatformOverview | null;
  platformError: string | null;
  bannedUsers: number | null;
  signups7d: number | null;
  signups30d: number | null;
  aiOps24h: number | null;
  aiOps7d: number | null;
  aiOps30d: number | null;
  /** مستخدمون استخدموا AI في الفترة (مؤشر نشاط تقريبي) */
  aiUsers24h: number | null;
  aiUsers7d: number | null;
  aiUsers30d: number | null;
  aiFailed7d: number | null;
  creditsCirculation: number | null;
  topFeatures: OwnerFeatureUsage[];
  pgReady: boolean;
}

export async function getOwnerOverview(): Promise<OwnerOverview> {
  const pgReady = isPgConfigured();
  const platformRes = await getPlatformOverview();

  const out: OwnerOverview = {
    platform: platformRes.data,
    platformError: platformRes.error,
    bannedUsers: null,
    signups7d: null,
    signups30d: null,
    aiOps24h: null,
    aiOps7d: null,
    aiOps30d: null,
    aiUsers24h: null,
    aiUsers7d: null,
    aiUsers30d: null,
    aiFailed7d: null,
    creditsCirculation: null,
    topFeatures: [],
    pgReady,
  };
  if (!pgReady) return out;

  try {
    const [banned, s7, s30, ops24, ops7, ops30, users24, users7, users30, failed7, credits, features] =
      await Promise.all([
        pgQuery<{ c: string }>(`SELECT count(*)::text c FROM public.profiles WHERE coalesce(is_banned, false)`),
        pgQuery<{ c: string }>(
          `SELECT count(*)::text c FROM public.profiles
            WHERE created_at IS NOT NULL AND created_at >= now() - interval '7 days'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(*)::text c FROM public.profiles
            WHERE created_at IS NOT NULL AND created_at >= now() - interval '30 days'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(*)::text c FROM public.ai_usage_events WHERE created_at >= now() - interval '24 hours'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(*)::text c FROM public.ai_usage_events WHERE created_at >= now() - interval '7 days'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(*)::text c FROM public.ai_usage_events WHERE created_at >= now() - interval '30 days'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(DISTINCT user_id)::text c FROM public.ai_usage_events
            WHERE user_id IS NOT NULL AND created_at >= now() - interval '24 hours'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(DISTINCT user_id)::text c FROM public.ai_usage_events
            WHERE user_id IS NOT NULL AND created_at >= now() - interval '7 days'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(DISTINCT user_id)::text c FROM public.ai_usage_events
            WHERE user_id IS NOT NULL AND created_at >= now() - interval '30 days'`
        ),
        pgQuery<{ c: string }>(
          `SELECT count(*)::text c FROM public.ai_usage_events
            WHERE status LIKE 'failed%' AND created_at >= now() - interval '7 days'`
        ),
        pgQuery<{ c: string }>(`SELECT coalesce(sum(delta), 0)::text c FROM public.ai_credit_ledger`),
        pgQuery<OwnerFeatureUsage>(
          `SELECT feature, count(*)::int AS ops,
                  count(*) FILTER (WHERE status LIKE 'failed%')::int AS failed,
                  count(DISTINCT user_id)::int AS users
             FROM public.ai_usage_events
            WHERE created_at >= now() - interval '30 days'
            GROUP BY feature
            ORDER BY ops DESC
            LIMIT 8`
        ),
      ]);

    const num = (r: { c: string }[] | undefined) => (r?.[0]?.c !== undefined ? parseInt(r[0].c, 10) : null);
    out.bannedUsers = num(banned);
    out.signups7d = num(s7);
    out.signups30d = num(s30);
    out.aiOps24h = num(ops24);
    out.aiOps7d = num(ops7);
    out.aiOps30d = num(ops30);
    out.aiUsers24h = num(users24);
    out.aiUsers7d = num(users7);
    out.aiUsers30d = num(users30);
    out.aiFailed7d = num(failed7);
    out.creditsCirculation = num(credits);
    out.topFeatures = features ?? [];
  } catch {
    // الأعمدة/الجداول المفقودة تعرض "غير متاح" — مش رقم مُختلق
  }

  return out;
}
