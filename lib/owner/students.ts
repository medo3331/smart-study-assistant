import { pgQuery, isPgConfigured } from "@/lib/admin/pg";

/**
 * 👑 طبقة بيانات Owner Command Center — قراءة فقط، مباشرة على Postgres (pg).
 *
 * القاعدة المعتمدة من الـPhase 0 Audit:
 * - الخطة الحالية: مصدر الحقيقة entitlements(kind='plan') النشطة.
 * - رصيد الكريدت: مجموع ai_credit_ledger.delta.
 * - آخر نشاط: آخر حدث في ai_usage_events (نشاط AI) — مش login history،
 *   ومكتوب في الواجهة بنفس الاسم الصريح "آخر نشاط AI".
 * - كل استعلام معزول في try/catch: فشل = null مع سبب واضح، مش رقم مُختلق.
 */

export interface StudentDirectoryRow {
  id: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  mag_code: string | null;
  created_at: string | null;
  is_banned: boolean;
  /** الخطة النشطة من entitlements — null يعني Free */
  plan_value: string | null;
  plan_expires_at: string | null;
  credit_balance: number | null;
  ai_ops_total: number | null;
  /** آخر نشاط AI مسجّل (ai_usage_events) — مؤشر تقريبي للدخول */
  last_ai_at: string | null;
}

export interface StudentDirectoryResult {
  rows: StudentDirectoryRow[];
  total: number | null;
  page: number;
  perPage: number;
  error: string | null;
}

export type StudentStatusFilter = "all" | "active" | "banned";
export type StudentPlanFilter = "all" | "premium" | "free";

export async function getStudentsDirectory(args: {
  q?: string;
  status?: StudentStatusFilter;
  plan?: StudentPlanFilter;
  page?: number;
  perPage?: number;
}): Promise<StudentDirectoryResult> {
  const perPage = Math.min(Math.max(args.perPage ?? 30, 10), 100);
  const page = Math.max(args.page ?? 1, 1);
  const offset = (page - 1) * perPage;
  const empty: StudentDirectoryResult = { rows: [], total: null, page, perPage, error: null };

  if (!isPgConfigured()) {
    return { ...empty, error: "DATABASE_URL غير متاح — قائمة الطلاب غير قابلة للعرض من هنا." };
  }

  const conditions: string[] = ["true"];
  const params: unknown[] = [];

  const q = args.q?.trim();
  if (q) {
    params.push(`%${q}%`);
    const idx = params.length;
    conditions.push(
      `(p.display_name ILIKE $${idx} OR p.email ILIKE $${idx} OR p.public_user_code ILIKE $${idx})`
    );
  }
  if (args.status === "banned") conditions.push("coalesce(p.is_banned, false)");
  if (args.status === "active") conditions.push("NOT coalesce(p.is_banned, false)");
  if (args.plan === "premium") conditions.push("active_plan.value IS NOT NULL");
  if (args.plan === "free") conditions.push("active_plan.value IS NULL");

  const where = conditions.join(" AND ");
  // left join lateral: أحدث خطة نشطة واحدة لكل مستخدم — نفس مصدر الحقيقة في overview.ts
  const baseFrom = `
    FROM public.profiles p
    LEFT JOIN LATERAL (
      SELECT e.value, e.expires_at
        FROM public.entitlements e
       WHERE e.user_id = p.id AND e.kind = 'plan'
         AND (e.expires_at IS NULL OR e.expires_at > now())
       ORDER BY e.granted_at DESC
       LIMIT 1
    ) active_plan ON true`;

  try {
    const countRes = await pgQuery<{ count: string }>(
      `SELECT count(*)::text AS count ${baseFrom} WHERE ${where}`,
      params
    );
    const total = countRes[0]?.count !== undefined ? parseInt(countRes[0].count, 10) : null;

    params.push(perPage, offset);
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;
    const rows = await pgQuery<StudentDirectoryRow>(
      `SELECT p.id::text AS id,
              p.display_name,
              p.email,
              p.avatar_url,
              p.public_user_code AS mag_code,
              p.created_at::text AS created_at,
              coalesce(p.is_banned, false) AS is_banned,
              active_plan.value AS plan_value,
              active_plan.expires_at::text AS plan_expires_at,
              (SELECT coalesce(sum(delta), 0)::int FROM public.ai_credit_ledger WHERE user_id = p.id) AS credit_balance,
              (SELECT count(*)::int FROM public.ai_usage_events WHERE user_id = p.id) AS ai_ops_total,
              (SELECT max(created_at)::text FROM public.ai_usage_events WHERE user_id = p.id) AS last_ai_at
         ${baseFrom}
        WHERE ${where}
        ORDER BY p.created_at DESC NULLS LAST
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params
    );
    return { rows, total, page, perPage, error: null };
  } catch (e) {
    return { ...empty, error: (e as { message?: string })?.message || "تعذر جلب قائمة الطلاب" };
  }
}

export interface StudentFeatureUsage {
  feature: string;
  ops: number;
  failed: number;
  last_used_at: string | null;
}

export interface StudentSubscriptionHistoryRow {
  id: string;
  plan_key: string;
  plan_name: string | null;
  duration_days: number;
  created_at: string;
  revoked_at: string | null;
  note: string | null;
}

export interface StudentLedgerRow {
  delta: number;
  reason: string | null;
  created_at: string;
}

export interface StudentFullProfile {
  id: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  mag_code: string | null;
  persona: string | null;
  role: string | null;
  created_at: string | null;
  is_banned: boolean;
  banned_at: string | null;
  ban_reason: string | null;
  restriction_until: string | null;
  warning_count: number | null;
  plan_value: string | null;
  plan_expires_at: string | null;
  plan_source: string | null;
  credit_balance: number | null;
  ai_ops_total: number | null;
  ai_ops_failed: number | null;
  last_ai_at: string | null;
  ai_ops_30d: number | null;
  featureUsage: StudentFeatureUsage[];
  subscriptionHistory: StudentSubscriptionHistoryRow[];
  ledger: StudentLedgerRow[];
  error: string | null;
}

export async function getStudentFullProfile(userId: string): Promise<StudentFullProfile | null> {
  if (!isPgConfigured()) return null;
  try {
    const [profileRes, featuresRes, subsRes, ledgerRes] = await Promise.all([
      pgQuery<Omit<StudentFullProfile, "featureUsage" | "subscriptionHistory" | "ledger" | "error">>(
        `SELECT p.id::text AS id,
                p.display_name, p.email, p.avatar_url,
                p.public_user_code AS mag_code, p.persona, p.role,
                p.created_at::text AS created_at,
                coalesce(p.is_banned, false) AS is_banned,
                p.banned_at::text AS banned_at, p.ban_reason,
                p.restriction_until::text AS restriction_until, p.warning_count,
                plan.value AS plan_value, plan.expires_at::text AS plan_expires_at, plan.source AS plan_source,
                (SELECT coalesce(sum(delta), 0)::int FROM public.ai_credit_ledger WHERE user_id = p.id) AS credit_balance,
                (SELECT count(*)::int FROM public.ai_usage_events WHERE user_id = p.id) AS ai_ops_total,
                (SELECT count(*)::int FROM public.ai_usage_events WHERE user_id = p.id AND status LIKE 'failed%') AS ai_ops_failed,
                (SELECT max(created_at)::text FROM public.ai_usage_events WHERE user_id = p.id) AS last_ai_at,
                (SELECT count(*)::int FROM public.ai_usage_events WHERE user_id = p.id AND created_at >= now() - interval '30 days') AS ai_ops_30d
           FROM public.profiles p
           LEFT JOIN LATERAL (
             SELECT e.value, e.expires_at, e.metadata->>'source' AS source
               FROM public.entitlements e
              WHERE e.user_id = p.id AND e.kind = 'plan'
                AND (e.expires_at IS NULL OR e.expires_at > now())
              ORDER BY e.granted_at DESC LIMIT 1
           ) plan ON true
          WHERE p.id = $1`,
        [userId]
      ),
      pgQuery<StudentFeatureUsage>(
        `SELECT feature, count(*)::int AS ops,
                count(*) FILTER (WHERE status LIKE 'failed%')::int AS failed,
                max(created_at)::text AS last_used_at
           FROM public.ai_usage_events
          WHERE user_id = $1
          GROUP BY feature
          ORDER BY ops DESC
          LIMIT 15`,
        [userId]
      ),
      pgQuery<StudentSubscriptionHistoryRow>(
        `SELECT a.id::text AS id, a.plan_key, sp.name AS plan_name, a.duration_days,
                a.created_at::text AS created_at, a.revoked_at::text AS revoked_at, a.note
           FROM public.subscription_activations a
           LEFT JOIN public.subscription_plans sp ON sp.plan_key = a.plan_key
          WHERE a.user_id = $1
          ORDER BY a.created_at DESC
          LIMIT 20`,
        [userId]
      ),
      pgQuery<StudentLedgerRow>(
        `SELECT delta, reason, created_at::text AS created_at
           FROM public.ai_credit_ledger
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT 15`,
        [userId]
      ),
    ]);

    const p = profileRes[0];
    if (!p) return null;
    return {
      ...p,
      featureUsage: featuresRes,
      subscriptionHistory: subsRes,
      ledger: ledgerRes,
      error: null,
    };
  } catch (e) {
    // الملف الكامل فشل — الصفحة تعرض الخطأ بدل أرقام ناقصة بصمت
    throw new Error((e as { message?: string })?.message || "تعذر جلب ملف الطالب");
  }
}
