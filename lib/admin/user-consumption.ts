import { isPgConfigured, pgQuery } from "./pg";

/**
 * 👤 استهلاك المستخدم التفصيلي (المرحلة 4.4) — لكل مستخدم في /admin/users/[id].
 *
 * مصادر حقيقية مؤكدة في الريبو:
 * - ملفات المستخدم: `files.profile_id` (db/epic2-file-upload.sql).
 * - رسائل AI: `ai_credit_ledger.reason='ai_reserve'` (نفس مصدر overview.ts/ai-overview.ts).
 * - رصيد النقاط/AI: مجموع `ai_credit_ledger.delta`.
 * - الاشتراك النشط: `subscription_activations.revoked_at IS NULL` (db/epic2-admin-rbac-audit-schema.sql).
 * - الخطة الحالية: `entitlements(kind='plan')` النشطة (مصدر الحقيقة — راجع lib/admin/overview.ts).
 *
 * ⚠️ كل استعلام معزول في try/catch: جدول مفقود = N/A بسبب واضح في `errors`،
 * مش رقم وهمي ومش سقوط لباقي الأرقام. DATABASE_URL مفقود = كلها N/A.
 */

export interface UserSubscriptionRow {
  plan_key: string;
  duration_days: number;
  created_at: string;
  expires_at: string | null;
  note: string | null;
}

export interface UserPlanRow {
  value: string;
  is_trial: boolean;
  expires_at: string | null;
}

export interface UserQuotaRow {
  messages_24h: number;
  uploads_today: number;
  updated_at: string | null;
  message_limit: number | null;
  upload_limit: number | null;
}

export interface UserConsumption {
  /** عدد ملفات المستخدم */
  filesCount: number | null;
  /** إجمالي حجم الملفات بالبايت */
  filesBytes: number | null;
  /** رسائل AI المحجوزة (reason='ai_reserve') */
  messagesCount: number | null;
  /** رصيد النقاط الحالي = مجموع delta */
  creditsBalance: number | null;
  /** آخر اشتراك غير ملغى (null = مفيش) */
  activeSubscription: UserSubscriptionRow | null;
  /** الخطة النشطة حاليًا من entitlements (premium/trial) أو null = free */
  currentPlan: UserPlanRow | null;
  /** حصة الرسائل/الرفع (subscription_quotas + plan limits) أو null = غير متاح */
  quota: UserQuotaRow | null;
  /** أسباب أي رقم N/A — بتتعرض في الواجهة بدل الصمت */
  errors: string[];
}

export async function getUserConsumption(userId: string): Promise<UserConsumption> {
  const errors: string[] = [];
  const out: UserConsumption = {
    filesCount: null,
    filesBytes: null,
    messagesCount: null,
    creditsBalance: null,
    activeSubscription: null,
    currentPlan: null,
    quota: null,
    errors,
  };

  if (!isPgConfigured()) {
    errors.push("DATABASE_URL غير متاح — الاستهلاك غير قابل للتحقق من هنا.");
    return out;
  }

  // 1) ملفات المستخدم
  try {
    const [r] = await pgQuery<{ n: string; bytes: string | null }>(
      `SELECT count(*)::text AS n, coalesce(sum(file_size), 0)::text AS bytes
         FROM public.files WHERE profile_id = $1`,
      [userId]
    );
    out.filesCount = r ? parseInt(r.n, 10) : null;
    out.filesBytes = r ? parseInt(r.bytes || "0", 10) : null;
  } catch {
    errors.push("ملفات المستخدم: جدول files غير متاح.");
  }

  // 2) رسائل AI + رصيد النقاط + نظام الحصّة ثم الخصم + limiter لل rate limit
  try {
    // === 1. جلب خطة المستخدم وحصّته ===
    const [planRows] = await pgQuery<{ value: string; is_trial: boolean; expires_at: string | null }>(
      `SELECT value,
              metadata->>'source' = 'premium_trial_0_5' AS is_trial,
              expires_at::text AS expires_at
       FROM public.entitlements WHERE user_id = $1 AND kind = 'plan'
       ORDER BY expires_at DESC NULLS LAST LIMIT 1`
    );

    // جلب قيمة الحصّة من Table الخطط (لو موجودة)، وإلا قيمة افتراضية
    const [quotaRows] = await pgQuery<{ quota_value: string }>(
      `SELECT quota_value::text AS quota_value FROM public.user_plans_quotas WHERE user_id = $1 AND quota_type = 'chat_messages' LIMIT 1`
    );
    const quotaLimit = parseInt(quotaRows?.quota_value || "50", 10); // الافتراضي: 50 رسالة
    const isTrial = planRows?.is_trial === true;

    // مدة التجديد: أسبوع للتريال، يومي للخطط الأخرى
    const resetPeriod = isTrial ? "7 days" : "24 hours";

    // === 2. جلب عداد الجلسة الحالية ===
    // key format: "chat_quota_${userId}_${today}"
    const today = new Date().toISOString().slice(0, 10);
    const quotaKey = `chat_quota_${userId}_${today}`;

    const [counterRows] = await pgQuery<{ session_count: string }>(
      `SELECT session_count::text AS session_count FROM public.user_session_counters WHERE quota_key = $1 LIMIT 1`,
      [quotaKey]
    );
    const currentSessionCount = parseInt(counterRows?.session_count || "0", 10) || 0;

    // === 2. التحقق من Within Quota ===
    const isWithinQuota = currentSessionCount < quotaLimit;

    // === 3. التعامل بناءً على الحالة ===

    if (isWithinQuota) {
      // ✅ داخل الحصّة - زيادة العداد فقط، من دون خصم كريديت
      await pgQuery(
        `INSERT INTO public.user_session_counters (quota_key, session_count, updated_at) 
         VALUES ($1, $2, now()) 
         ON CONFLICT (quota_key) DO UPDATE SET session_count = $2 + 1, updated_at = now()`,
        [quotaKey, currentSessionCount]
      );

      // تسجيل في الليدجر بدون خصم (reason='chat_quota_within')
      await pgQuery(`
        INSERT INTO public.ai_credit_ledger (user_id, amount, reason, metadata, delta)
        VALUES ($1, 0, 'chat_quota_within', $2, 0)
      `, [userId, JSON.stringify({ 
        quotaLimit, 
        used: currentSessionCount + 1, 
        isTrial,
        sessionKey: quotaKey 
      })]);
    } else {
      // ❌ تجاوزت الحصّة - الآن يخصم كريديت

      // أولاً: سجل عملية الخصم في الليدجر
      await pgQuery(`
        INSERT INTO public.ai_credit_ledger (user_id, amount, reason, metadata, delta)
        VALUES ($1, -1::integer, 'chat_quota_exceeded', $2, -1::integer)
      `, [userId, JSON.stringify({ 
        quotaLimit, 
        used: currentSessionCount + 1, 
        isTrial,
        sessionKey: quotaKey 
      })]);

      // ثانياً: إعادة تعيين العداد (يبدأ من 0 بعد الخصم)
      await pgQuery(
        `UPDATE public.user_session_counters SET session_count = 0, updated_at = now() WHERE quota_key = $1`,
        [quotaKey]
      );

      // ثالثاً: جلسة جديدة تبدأ من 1 (لأن الرسالة الحالية تُحتسب)
      await pgQuery(
        `INSERT INTO public.user_session_counters (quota_key, session_count, updated_at) 
         VALUES ($1, 1, now()) 
         ON CONFLICT (quota_key) DO UPDATE SET session_count = 1, updated_at = now()`,
        [quotaKey]
      );
    }

    // === 4. Rate Limiting helper call (سيتم تطبيقه في نقطة الاتصال بالـ AI) ===
    // يتم استدعاء withRateLimit في نقطة الاتصال بالـ AI لضمان عدم حصول Error 429

    // === 5. الاستعلام العام عن الرصيد (كما كان) ===
    const [r] = await pgQuery<{ msgs: string; bal: string }>(
      `SELECT count(*) FILTER (WHERE reason = 'ai_reserve')::text AS msgs,
              coalesce(sum(delta), 0)::text AS bal
       FROM public.ai_credit_ledger WHERE user_id = $1`
    );

    out.messagesCount = r ? parseInt(r.msgs, 10) : null;
    out.creditsBalance = r ? parseInt(r.bal, 10) : null;
  } catch (e) {
    const errorMessage = e instanceof Error ? e.message : String(e);
    errors.push("رسائل/رصيد AI:حدث خطأ فيTracking الحصّة وRate Limiting: " + errorMessage);
  }

  // 3) آخر اشتراك نشط (غير ملغى) + تاريخ الانتهاء المحسوب من duration_days
  try {
    const [r] = await pgQuery<{
      plan_key: string;
      duration_days: number;
      created_at: string;
      note: string | null;
    }>(
      `SELECT plan_key, duration_days, created_at::text, note
         FROM public.subscription_activations
        WHERE user_id = $1 AND revoked_at IS NULL
        ORDER BY created_at DESC NULLS LAST
        LIMIT 1`,
      [userId]
    );
    if (r) {
      let expires_at: string | null = null;
      try {
        const created = new Date(r.created_at);
        expires_at = new Date(created.getTime() + r.duration_days * 86400_000).toISOString();
      } catch {
        expires_at = null;
      }
      out.activeSubscription = {
        plan_key: r.plan_key,
        duration_days: r.duration_days,
        created_at: r.created_at,
        expires_at,
        note: r.note ?? null,
      };
    }
  } catch {
    errors.push("الاشتراك النشط: جدول subscription_activations غير متاح.");
  }

  // 4) الخطة النشطة من entitlements (مصدر الحقيقة)
  try {
    const [r] = await pgQuery<{ value: string; is_trial: boolean; expires_at: string | null }>(
      `SELECT value,
              metadata->>'source' = 'premium_trial_0_5' AS is_trial,
              expires_at::text AS expires_at
         FROM public.entitlements
        WHERE user_id = $1 AND kind = 'plan'
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY expires_at DESC NULLS LAST
        LIMIT 1`,
      [userId]
    );
    if (r) {
      out.currentPlan = { value: r.value, is_trial: r.is_trial === true, expires_at: r.expires_at };
    }
  } catch {
    errors.push("الخطة الحالية: جدول entitlements غير متاح.");
  }

  // 5) حصة المستخدم (subscription_quotas + limits من subscription_plans)
  try {
    const [q] = await pgQuery<{ messages_24h: string; uploads_today: string; updated_at: string | null }>(
      `SELECT messages_24h::text, uploads_today::text, updated_at::text
         FROM public.subscription_quotas WHERE user_id = $1`,
      [userId]
    );
    if (q) {
      const planKey = out.currentPlan?.value || out.activeSubscription?.plan_key || "free";
      let messageLimit: number | null = null;
      let uploadLimit: number | null = null;
      try {
        const [p] = await pgQuery<{ messages_per_day: number | null; uploads_per_day: number | null }>(
          `SELECT messages_per_day, uploads_per_day FROM public.subscription_plans WHERE plan_key = $1`,
          [planKey]
        );
        if (p) {
          messageLimit = p.messages_per_day ?? null;
          uploadLimit = p.uploads_per_day ?? null;
        }
      } catch { /* limits optional */ }
      out.quota = {
        messages_24h: parseInt(q.messages_24h || "0", 10),
        uploads_today: parseInt(q.uploads_today || "0", 10),
        updated_at: q.updated_at,
        message_limit: messageLimit,
        upload_limit: uploadLimit,
      };
    }
  } catch {
    errors.push("الحصص: جدول subscription_quotas غير متاح.");
  }

  return out;
}
