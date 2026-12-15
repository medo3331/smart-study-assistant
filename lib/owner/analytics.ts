import { pgQuery, isPgConfigured } from "@/lib/admin/pg";

/**
 * 📈 تحليلات النشاط — Owner Phase 2.
 *
 * تعريف "النشاط" الموحّد (Union): أي حدث engagement موثّق (نبضة حضور/
 * امتحان/دراسة...) أو أي استخدام AI. النبضات (session_heartbeat) بدأت
 * مع Phase 2 — البيانات الأقدم منها مش موجودة، فالأيام الأولى هتعتمد
 * على استخدام AI وحده، والأرقام بتظهر كما هي بدون تعبئة.
 *
 * كل الاستعلامات على توقيت Africa/Cairo لأن ده توقيت المستخدمين الفعلي.
 */

/** تعبير النشاط الموحد — يُدمج في كل استعلام. */
const ACTIVITY_UNION = `
  SELECT user_id, occurred_at AS at FROM public.engagement_events
   WHERE user_id IS NOT NULL
  UNION ALL
  SELECT user_id, created_at FROM public.ai_usage_events
   WHERE user_id IS NOT NULL`;

export interface DailyActiveRow {
  day: string;
  users: number;
}

export interface RetentionLists {
  /** سجلوا قبل 7+ أيام ومستخدموش أي حاجة أبدًا */
  registeredUnused: { id: string; display_name: string | null; email: string | null; days_since_signup: number }[];
  registeredUnusedTotal: number | null;
  /** كانوا نشطين ووقفوا — آخر نشاط من 7 لـ45 يوم */
  gone: { id: string; display_name: string | null; email: string | null; last_activity: string; days_inactive: number }[];
  goneTotal: number | null;
  /** رجعوا بعد غياب: نشطين آخر 7 أيام + غايبين 7–30 قبلها + نشطين قبلها */
  returned: { id: string; display_name: string | null; email: string | null }[];
  returnedTotal: number | null;
}

export interface OwnerAnalytics {
  dailyActive: DailyActiveRow[];
  /** مستخدمون نشطون اليوم (توقيت القاهرة) */
  dau: number | null;
  /** آخر 7 أيام */
  wau: number | null;
  /** آخر 30 يوم */
  mau: number | null;
  /** النشطون كنسبة من إجمالي الحسابات (MAU/الإجمالي) */
  stickiness: number | null;
  retention: RetentionLists;
  /** أيام بيانات متاحة منذ بدء التتبع الموحد */
  trackingDays: number | null;
  error: string | null;
}

export async function getOwnerAnalytics(days = 30): Promise<OwnerAnalytics> {
  const out: OwnerAnalytics = {
    dailyActive: [],
    dau: null,
    wau: null,
    mau: null,
    stickiness: null,
    retention: {
      registeredUnused: [],
      registeredUnusedTotal: null,
      gone: [],
      goneTotal: null,
      returned: [],
      returnedTotal: null,
    },
    trackingDays: null,
    error: null,
  };
  if (!isPgConfigured()) {
    out.error = "DATABASE_URL غير متاح — التحليلات غير قابلة للعرض من هنا.";
    return out;
  }

  try {
    const [seriesRes, windowsRes, unusedCountRes, unusedRes, goneCountRes, goneRes, returnedCountRes, returnedRes] = await Promise.all([
      pgQuery<DailyActiveRow>(
        `WITH activity AS (${ACTIVITY_UNION})
         SELECT to_char((at AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD') AS "day",
                count(DISTINCT user_id)::int AS users
           FROM activity
          WHERE at >= now() - ($1 || ' days')::interval
          GROUP BY 1 ORDER BY 1`,
        [days]
      ),
      pgQuery<{ dau: string; wau: string; mau: string; total: string; first_at: string | null }>(
        `WITH activity AS (${ACTIVITY_UNION})
         SELECT
           (SELECT count(DISTINCT user_id)::text FROM activity
             WHERE (at AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date) AS dau,
           (SELECT count(DISTINCT user_id)::text FROM activity WHERE at >= now() - interval '7 days') AS wau,
           (SELECT count(DISTINCT user_id)::text FROM activity WHERE at >= now() - interval '30 days') AS mau,
           (SELECT count(*)::text FROM public.profiles) AS total,
           (SELECT min(at)::text FROM activity) AS first_at`,
        []
      ),
      pgQuery<{ n: string }>(
        `WITH activity AS (${ACTIVITY_UNION})
         SELECT count(*)::text AS n
           FROM public.profiles p
          WHERE p.created_at < now() - interval '7 days'
            AND NOT coalesce(p.is_banned, false)
            AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.user_id = p.id)`,
        []
      ),
      pgQuery<{ id: string; display_name: string | null; email: string | null; days_since_signup: number }>(
        `WITH activity AS (${ACTIVITY_UNION})
         SELECT p.id::text AS id, p.display_name, p.email,
                extract(day FROM now() - p.created_at)::int AS days_since_signup
           FROM public.profiles p
          WHERE p.created_at < now() - interval '7 days'
            AND NOT coalesce(p.is_banned, false)
            AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.user_id = p.id)
          ORDER BY p.created_at ASC
          LIMIT 15`,
        []
      ),
      pgQuery<{ n: string }>(
        `WITH activity AS (${ACTIVITY_UNION}),
         per_user AS (
           SELECT user_id, max(at) AS last_activity FROM activity GROUP BY user_id
         )
         SELECT count(*)::text AS n
           FROM per_user u
           JOIN public.profiles p ON p.id = u.user_id
          WHERE u.last_activity < now() - interval '7 days'
            AND u.last_activity >= now() - interval '45 days'
            AND NOT coalesce(p.is_banned, false)`,
        []
      ),
      pgQuery<{ id: string; display_name: string | null; email: string | null; last_activity: string; days_inactive: number }>(
        `WITH activity AS (${ACTIVITY_UNION})
         SELECT p.id::text AS id, p.display_name, p.email,
                a.last_activity::text AS last_activity,
                extract(day FROM now() - a.last_activity)::int AS days_inactive
           FROM (
             SELECT user_id, max(at) AS last_activity
               FROM activity GROUP BY user_id
           ) a
           JOIN public.profiles p ON p.id = a.user_id
          WHERE a.last_activity < now() - interval '7 days'
            AND a.last_activity >= now() - interval '45 days'
            AND NOT coalesce(p.is_banned, false)
          ORDER BY a.last_activity ASC
          LIMIT 15`,
        []
      ),
      pgQuery<{ n: string }>(
        `WITH activity AS (${ACTIVITY_UNION}),
         per_user AS (
           SELECT user_id,
                  count(*) FILTER (WHERE at >= now() - interval '7 days') AS recent,
                  count(*) FILTER (WHERE at < now() - interval '7 days' AND at >= now() - interval '30 days') AS gap,
                  count(*) FILTER (WHERE at < now() - interval '30 days') AS earlier
             FROM activity GROUP BY user_id
         )
         SELECT count(*)::text AS n
           FROM per_user u
           JOIN public.profiles p ON p.id = u.user_id
          WHERE u.recent > 0 AND u.gap = 0 AND u.earlier > 0
            AND NOT coalesce(p.is_banned, false)`,
        []
      ),
      pgQuery<{ id: string; display_name: string | null; email: string | null }>(
        `WITH activity AS (${ACTIVITY_UNION}),
         per_user AS (
           SELECT user_id,
                  count(*) FILTER (WHERE at >= now() - interval '7 days') AS recent,
                  count(*) FILTER (WHERE at < now() - interval '7 days' AND at >= now() - interval '30 days') AS gap,
                  count(*) FILTER (WHERE at < now() - interval '30 days') AS earlier
             FROM activity GROUP BY user_id
         )
         SELECT p.id::text AS id, p.display_name, p.email
           FROM per_user u
           JOIN public.profiles p ON p.id = u.user_id
          WHERE u.recent > 0 AND u.gap = 0 AND u.earlier > 0
            AND NOT coalesce(p.is_banned, false)
          LIMIT 15`,
        []
      ),
    ]);

    const num = (r: { n: string }[] | undefined) => (r?.[0]?.n !== undefined ? parseInt(r[0].n, 10) : null);
    const unusedTotal = num(unusedCountRes);
    const goneTotal = num(goneCountRes);
    const returnedTotal = num(returnedCountRes);

    out.dailyActive = seriesRes;
    const w = windowsRes[0];
    if (w) {
      out.dau = w.dau !== undefined ? parseInt(w.dau, 10) : null;
      out.wau = w.wau !== undefined ? parseInt(w.wau, 10) : null;
      out.mau = w.mau !== undefined ? parseInt(w.mau, 10) : null;
      const total = w.total !== undefined ? parseInt(w.total, 10) : null;
      if (out.mau !== null && total !== null && total > 0) {
        out.stickiness = Math.round((out.mau / total) * 100);
      }
      out.trackingDays = w.first_at ? Math.ceil((Date.now() - new Date(w.first_at).getTime()) / 86_400_000) : null;
    }
    out.retention = {
      registeredUnused: unusedRes,
      registeredUnusedTotal: unusedTotal,
      gone: goneRes,
      goneTotal: goneTotal,
      returned: returnedRes,
      returnedTotal: returnedTotal,
    };
  } catch (e) {
    out.error = (e as { message?: string })?.message || "تعذر جلب تحليلات النشاط";
  }
  return out;
}

export interface StudentJourney {
  first_activity: string | null;
  last_activity: string | null;
  active_days_30: number | null;
  active_days_total: number | null;
  /** من التسجيل لأول استخدام (أيام) — null لو لسه مستخدمش */
  signup_to_first_use_days: number | null;
  error: string | null;
}

/** رحلة الطالب: أول استخدام، آخر نشاط، أيام النشاط — من مصادر النشاط الموحدة. */
export async function getStudentJourney(userId: string): Promise<StudentJourney> {
  const empty: StudentJourney = {
    first_activity: null,
    last_activity: null,
    active_days_30: null,
    active_days_total: null,
    signup_to_first_use_days: null,
    error: null,
  };
  if (!isPgConfigured()) return { ...empty, error: "DATABASE_URL غير متاح" };
  try {
    const [act] = await pgQuery<{
      first_activity: string | null;
      last_activity: string | null;
      d30: string;
      total: string;
      created_at: string | null;
    }>(
      `WITH activity AS (${ACTIVITY_UNION}),
       mine AS (SELECT at FROM activity WHERE user_id = $1)
       SELECT min(at)::text AS first_activity,
              max(at)::text AS last_activity,
              count(DISTINCT (at AT TIME ZONE 'Africa/Cairo')::date)
                FILTER (WHERE at >= now() - interval '30 days')::text AS d30,
              count(DISTINCT (at AT TIME ZONE 'Africa/Cairo')::date)::text AS total,
              (SELECT created_at::text FROM public.profiles WHERE id = $1) AS created_at
         FROM mine`,
      [userId]
    );
    if (!act) return empty;
    const signupToFirst =
      act.first_activity && act.created_at
        ? Math.max(0, Math.ceil((new Date(act.first_activity).getTime() - new Date(act.created_at).getTime()) / 86_400_000))
        : null;
    return {
      first_activity: act.first_activity,
      last_activity: act.last_activity,
      active_days_30: act.d30 !== undefined ? parseInt(act.d30, 10) : null,
      active_days_total: act.total !== undefined ? parseInt(act.total, 10) : null,
      signup_to_first_use_days: signupToFirst,
      error: null,
    };
  } catch (e) {
    return { ...empty, error: (e as { message?: string })?.message || "تعذر جلب رحلة الطالب" };
  }
}
