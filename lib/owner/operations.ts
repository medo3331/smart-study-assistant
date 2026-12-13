import { pgQuery, isPgConfigured } from "@/lib/admin/pg";

/**
 * 🛠️ Owner Phase 4 — العمليات المتقدمة:
 *   ١. السجل الموحّد المجمَّع (admin_audit_log): إحصائيات + توزيع + آخر عمليات.
 *   ٢. التنبيهات المحسوبة من البيانات الموجودة فعلًا (بدون اختلاق).
 *   ٣. التقرير الدوري (أسبوع/شهر) من نفس مصادر الحقيقة.
 *
 * القاعدة ثابتة: أي مصدر مش متاح → الحقل null والواجهة تعرض "غير متاح".
 * التنبيه اللي ميقدرش يحسب بياناته بيتشال — الغياب مش بيانات، فمش بنعرضه.
 */

const ACTIVITY_UNION = `
  SELECT user_id, occurred_at AS at FROM public.engagement_events
   WHERE user_id IS NOT NULL
  UNION ALL
  SELECT user_id, created_at FROM public.ai_usage_events
   WHERE user_id IS NOT NULL`;

// ─────────────────────────── ١) السجل المجمَّع ───────────────────────────

export interface AuditTotals {
  total: number | null;
  last7: number | null;
  fail: number | null;
  blocked: number | null;
  /** أسئلة المساعد الذكي المسجّلة (action = owner.ai_assistant) */
  aiQuestions: number | null;
}

export interface AuditByAction {
  action: string;
  pass: number;
  fail: number;
  blocked: number;
}

export interface AuditByActor {
  actor: string;
  ops: number;
  lastAt: string;
}

export interface AuditRecentRow {
  id: string;
  actorEmail: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  result: string;
  createdAt: string;
}

export interface OwnerOperations {
  totals: AuditTotals;
  byAction: AuditByAction[];
  byActor: AuditByActor[];
  recent: AuditRecentRow[];
  error: string | null;
}

export async function getOwnerOperations(): Promise<OwnerOperations> {
  const out: OwnerOperations = {
    totals: { total: null, last7: null, fail: null, blocked: null, aiQuestions: null },
    byAction: [],
    byActor: [],
    recent: [],
    error: null,
  };
  if (!isPgConfigured()) {
    out.error = "DATABASE_URL غير متاح — السجل غير قابل للعرض من هنا.";
    return out;
  }

  try {
    const [totals, byAction, byActor, recent] = await Promise.all([
      pgQuery<Record<string, string>>(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE created_at >= now() - interval '7 days')::text AS last7,
                count(*) FILTER (WHERE result = 'FAIL')::text AS fail,
                count(*) FILTER (WHERE result = 'BLOCKED')::text AS blocked,
                count(*) FILTER (WHERE action = 'owner.ai_assistant')::text AS ai_questions
           FROM public.admin_audit_log`
      ),
      pgQuery<AuditByAction>(
        `SELECT action,
                count(*) FILTER (WHERE result = 'PASS')::int AS pass,
                count(*) FILTER (WHERE result = 'FAIL')::int AS fail,
                count(*) FILTER (WHERE result = 'BLOCKED')::int AS blocked
           FROM public.admin_audit_log
          GROUP BY action
          ORDER BY count(*) DESC`
      ),
      pgQuery<AuditByActor>(
        `SELECT coalesce(actor_email, '(غير معروف)') AS actor,
                count(*)::int AS ops,
                max(created_at)::text AS "lastAt"
           FROM public.admin_audit_log
          GROUP BY 1
          ORDER BY ops DESC
          LIMIT 8`
      ),
      pgQuery<AuditRecentRow>(
        `SELECT id::text AS id, actor_email AS "actorEmail", action,
                resource_type AS "resourceType", resource_id AS "resourceId",
                result, created_at::text AS "createdAt"
           FROM public.admin_audit_log
          ORDER BY created_at DESC
          LIMIT 15`
      ),
    ]);

    const n = (v: string | undefined) => (v !== undefined ? parseInt(v, 10) : null);
    out.totals = {
      total: n(totals[0]?.total),
      last7: n(totals[0]?.last7),
      fail: n(totals[0]?.fail),
      blocked: n(totals[0]?.blocked),
      aiQuestions: n(totals[0]?.ai_questions),
    };
    out.byAction = byAction;
    out.byActor = byActor;
    out.recent = recent;
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

// ─────────────────────────── ٢) التنبيهات ───────────────────────────

export interface OwnerAlert {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  count: number | null;
  href?: string;
}

export interface ExpiringPlanRow {
  userId: string;
  name: string | null;
  email: string | null;
  plan: string;
  expiresAt: string;
}

export interface OwnerAlerts {
  alerts: OwnerAlert[];
  expiringPlans: ExpiringPlanRow[];
  /** نسبة فشل استخدام AI آخر 7 أيام (0–100) — للعرض التفصيلي */
  aiFailureRatio: number | null;
  computedAt: string;
}

export async function getOwnerAlerts(): Promise<OwnerAlerts> {
  const out: OwnerAlerts = { alerts: [], expiringPlans: [], aiFailureRatio: null, computedAt: new Date().toISOString() };
  if (!isPgConfigured()) return out;

  const alerts = out.alerts;

  // عمليات إدارية فاشلة آخر 7 أيام — مع أكثر الأنواع فشلًا
  try {
    const rows = await pgQuery<{ action: string; c: number }>(
      `SELECT action, count(*)::int AS c
         FROM public.admin_audit_log
        WHERE result = 'FAIL' AND created_at >= now() - interval '7 days'
        GROUP BY action ORDER BY c DESC LIMIT 3`
    );
    const total = rows.reduce((a, b) => a + b.c, 0);
    if (total > 0) {
      const names = rows.map((r) => `${r.action} (${r.c})`).join("، ");
      alerts.push({
        id: "audit-fails",
        severity: total >= 20 ? "critical" : "warning",
        title: `عمليات إدارية فاشلة آخر 7 أيام: ${total}`,
        detail: `أكثر الأنواع فشلًا: ${names}. الفشل المتكرر على نفس الإجراء بيدل على مشكلة في التكامل أو الصلاحيات — راجع السجل الكامل.`,
        count: total,
        href: "/admin/audit-log?result=FAIL",
      });
    }
  } catch {
    /* المصدر غير متاح — التنبيه بيتشال مش بيتختلق */
  }

  // نسبة فشل استخدام AI آخر 7 أيام
  try {
    const r = await pgQuery<{ total: string; failed: string }>(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE status LIKE 'failed%')::text AS failed
         FROM public.ai_usage_events
        WHERE created_at >= now() - interval '7 days'`
    );
    const total = parseInt(r[0]?.total ?? "0", 10);
    const failed = parseInt(r[0]?.failed ?? "0", 10);
    if (total >= 10) {
      const ratio = Math.round((failed / total) * 100);
      out.aiFailureRatio = ratio;
      if (ratio >= 10) {
        alerts.push({
          id: "ai-failure-ratio",
          severity: ratio >= 30 ? "critical" : "warning",
          title: `نسبة فشل استخدام AI مرتفعة: ${ratio}%`,
          detail: `${failed} عملية فاشلة من ${total} آخر 7 أيام. نسبة طبيعية أقل من 10% — راجع أخطاء الموديلات أو الحصص.`,
          count: failed,
        });
      }
    }
  } catch {
    /* غير متاح */
  }

  // اشتراكات تنتهي خلال 7 أيام
  try {
    const rows = await pgQuery<ExpiringPlanRow>(
      `SELECT en.user_id AS "userId", p.display_name AS name, p.email,
              en.value AS plan, en.expires_at::text AS "expiresAt"
         FROM public.entitlements en
         LEFT JOIN public.profiles p ON p.id = en.user_id
        WHERE en.kind = 'plan'
          AND en.expires_at IS NOT NULL
          AND en.expires_at >= now()
          AND en.expires_at < now() + interval '7 days'
        ORDER BY en.expires_at`
    );
    out.expiringPlans = rows;
    if (rows.length > 0) {
      alerts.push({
        id: "expiring-plans",
        severity: "info",
        title: `اشتراكات تنتهي خلال 7 أيام: ${rows.length}`,
        detail: "افتح ملف كل طالب لو حبيت تمدد الاشتراك أو تتابع التجديد قبل الانتهاء.",
        count: rows.length,
      });
    }
  } catch {
    /* غير متاح */
  }

  // طلاب غايبين (7–45 يوم بدون نشاط) — مرشحون لحملة رجوع
  try {
    const r = await pgQuery<{ n: string }>(
      `WITH activity AS (${ACTIVITY_UNION})
       SELECT count(*)::text AS n
         FROM public.profiles p
        WHERE NOT coalesce(p.is_banned, false)
          AND EXISTS (SELECT 1 FROM activity a WHERE a.user_id = p.id AND a.at < now() - interval '7 days')
          AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.user_id = p.id AND a.at >= now() - interval '7 days')`
    );
    const gone = parseInt(r[0]?.n ?? "0", 10);
    if (gone > 0) {
      alerts.push({
        id: "gone-users",
        severity: "info",
        title: `طلاب غايبين عن المنصة: ${gone}`,
        detail: "عندهم نشاط سابق ووقفوا آخر 7 أيام — قائمة الحملة المرشّحة في النظرة العامة.",
        count: gone,
        href: "/owner",
      });
    }
  } catch {
    /* غير متاح */
  }

  // حسابات محظورة حاليًا
  try {
    const r = await pgQuery<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.profiles WHERE coalesce(is_banned, false)`
    );
    const banned = parseInt(r[0]?.n ?? "0", 10);
    if (banned > 0) {
      alerts.push({
        id: "banned-users",
        severity: "info",
        title: `حسابات محظورة حاليًا: ${banned}`,
        detail: "راجعها دوريًا — الحظر المؤقت المفروض يتراجع لما يخلص سببه.",
        count: banned,
        href: "/owner/students?status=banned",
      });
    }
  } catch {
    /* غير متاح */
  }

  // صحة السجل نفسه: مفيش أي عملية إدارية مسجلة آخر 7 أيام
  try {
    const r = await pgQuery<{ n: string }>(
      `SELECT count(*)::text AS n FROM public.admin_audit_log WHERE created_at >= now() - interval '7 days'`
    );
    const last7 = parseInt(r[0]?.n ?? "0", 10);
    if (last7 === 0) {
      alerts.push({
        id: "audit-silent",
        severity: "warning",
        title: "مفيش أي عملية إدارية مسجّلة آخر 7 أيام",
        detail: "ده ممكن يكون طبيعي لو مفيش إدارة حصلت، لكن لو حد اشتغل في الفترة دي يبقى السجل مش بيتسجل — راجع recordAuditLog.",
        count: 0,
      });
    }
  } catch {
    /* غير متاح */
  }

  // الترتيب: الأشد أولًا
  const order = { critical: 0, warning: 1, info: 2 } as const;
  alerts.sort((a, b) => order[a.severity] - order[b.severity]);
  return out;
}

// ─────────────────────────── ٣) التقرير الدوري ───────────────────────────

export type ReportPeriod = "week" | "lastWeek" | "month" | "lastMonth";

export const REPORT_PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: "week", label: "الأسبوع الحالي" },
  { id: "lastWeek", label: "الأسبوع اللي فات" },
  { id: "month", label: "الشهر الحالي" },
  { id: "lastMonth", label: "الشهر اللي فات" },
];

/** حدود الفترة بتُحسب داخل SQL بتوقيت Africa/Cairo — نفس منطق التحليلات. */
function periodWhere(col: string, period: ReportPeriod): string {
  switch (period) {
    case "week":
      return `${col} >= (date_trunc('week', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')`;
    case "lastWeek":
      return `${col} >= (date_trunc('week', now() AT TIME ZONE 'Africa/Cairo') - interval '7 days') AT TIME ZONE 'Africa/Cairo'
              AND ${col} < (date_trunc('week', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')`;
    case "month":
      return `${col} >= (date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')`;
    case "lastMonth":
      return `${col} >= (date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') - interval '1 month') AT TIME ZONE 'Africa/Cairo'
              AND ${col} < (date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')`;
  }
}

export interface ReportPlanGrant {
  plan: string;
  n: number;
}

export interface ReportFeature {
  feature: string;
  ops: number;
  users: number;
}

export interface OwnerReport {
  period: ReportPeriod;
  signups: number | null;
  activeUsers: number | null;
  aiOps: number | null;
  aiFailed: number | null;
  creditsGranted: number | null;
  creditsSpent: number | null;
  creditOps: number | null;
  planGrants: ReportPlanGrant[];
  adminPass: number | null;
  adminFail: number | null;
  topFeatures: ReportFeature[];
  error: string | null;
}

export function isReportPeriod(v: string | undefined): v is ReportPeriod {
  return v === "week" || v === "lastWeek" || v === "month" || v === "lastMonth";
}

export async function getOwnerReport(period: ReportPeriod): Promise<OwnerReport> {
  const out: OwnerReport = {
    period,
    signups: null,
    activeUsers: null,
    aiOps: null,
    aiFailed: null,
    creditsGranted: null,
    creditsSpent: null,
    creditOps: null,
    planGrants: [],
    adminPass: null,
    adminFail: null,
    topFeatures: [],
    error: null,
  };
  if (!isPgConfigured()) {
    out.error = "DATABASE_URL غير متاح — التقرير غير قابل للعرض من هنا.";
    return out;
  }

  try {
    const [signups, active, ai, credits, plans, audit, features] = await Promise.all([
      pgQuery<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.profiles WHERE ${periodWhere("created_at", period)}`
      ),
      pgQuery<{ n: string }>(
        `WITH activity AS (${ACTIVITY_UNION})
         SELECT count(DISTINCT user_id)::text AS n FROM activity WHERE ${periodWhere("at", period)}`
      ),
      pgQuery<Record<string, string>>(
        `SELECT count(*)::text AS ops,
                count(*) FILTER (WHERE status LIKE 'failed%')::text AS failed
           FROM public.ai_usage_events WHERE ${periodWhere("created_at", period)}`
      ),
      pgQuery<Record<string, string>>(
        `SELECT coalesce(sum(delta) FILTER (WHERE delta > 0), 0)::text AS granted,
                coalesce(abs(sum(delta) FILTER (WHERE delta < 0)), 0)::text AS spent,
                count(*)::text AS ops
           FROM public.ai_credit_ledger WHERE ${periodWhere("created_at", period)}`
      ),
      pgQuery<ReportPlanGrant>(
        `SELECT value AS plan, count(*)::int AS n
           FROM public.entitlements
          WHERE kind = 'plan' AND ${periodWhere("granted_at", period)}
          GROUP BY value ORDER BY n DESC`
      ),
      pgQuery<Record<string, string>>(
        `SELECT count(*) FILTER (WHERE result = 'PASS')::text AS pass,
                count(*) FILTER (WHERE result = 'FAIL')::text AS fail
           FROM public.admin_audit_log WHERE ${periodWhere("created_at", period)}`
      ),
      pgQuery<ReportFeature>(
        `SELECT feature, count(*)::int AS ops, count(DISTINCT user_id)::int AS users
           FROM public.ai_usage_events
          WHERE ${periodWhere("created_at", period)}
          GROUP BY feature ORDER BY ops DESC LIMIT 5`
      ),
    ]);

    const n = (v: string | undefined) => (v !== undefined ? parseInt(v, 10) : null);
    out.signups = n(signups[0]?.n);
    out.activeUsers = n(active[0]?.n);
    out.aiOps = n(ai[0]?.ops);
    out.aiFailed = n(ai[0]?.failed);
    out.creditsGranted = n(credits[0]?.granted);
    out.creditsSpent = n(credits[0]?.spent);
    out.creditOps = n(credits[0]?.ops);
    out.planGrants = plans;
    out.adminPass = n(audit[0]?.pass);
    out.adminFail = n(audit[0]?.fail);
    out.topFeatures = features;
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}
