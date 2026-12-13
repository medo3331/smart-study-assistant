-- ============================================================================
-- weekly-plans.sql — تحويل باقات الاشتراك لأسبوعية (موافقة صاحب المنتج)
-- ============================================================================
-- الأسعار الأسبوعية البسيطة (نفس الاقتصاد الشهري مقسومًا):
--   basic: 99ج/شهر → 25ج/أسبوع (كريدت 100/شهر → 25/أسبوع)
--   pro:   199ج/شهر → 50ج/أسبوع (كريدت 400/شهر → 100/أسبوع)
--   ultra: 399ج/شهر → 100ج/أسبوع (كريدت 1000/شهر → 250/أسبوع)
-- free يبقى كما هو (مجاني — 50 كريدت شهريًا).
--
-- ⚠️ أعمدة `price_monthly` / `credits_monthly` تُفسَّر الآن كـ«قيمة الفترة»:
--   للباقات المدفوعة الفترة = أسبوع، لـ free = شهر. (إعادة تسمية الأعمدة
--   تتطلب لمس كل الكود — مؤجلة، والتعليق هنا هو التوثيق.)
--
-- ملاحظة انتقالية: مشتركو الشهر الحالي أخذوا منحة `monthly:` كاملة بالفعل
--   (نافذة 1-3) — أول أسبوع بعد التطبيق لن يضاعفها (مرجع أسبوعي مستقل).
-- ============================================================================

-- ١) الأسعار والكريدت الأسبوعي
UPDATE public.subscription_plans SET price_monthly = 25.00, credits_monthly = 25  WHERE plan_key = 'basic';
UPDATE public.subscription_plans SET price_monthly = 50.00, credits_monthly = 100 WHERE plan_key = 'pro';
UPDATE public.subscription_plans SET price_monthly = 100.00, credits_monthly = 250 WHERE plan_key = 'ultra';

-- ٢) السماح بمصدر منحة 'weekly' في credit_grants (القيد الحي)
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
  FROM pg_constraint
  WHERE conrelid = 'public.credit_grants'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%source%';
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.credit_grants DROP CONSTRAINT %I', v_con);
  END IF;
END $$;

ALTER TABLE public.credit_grants
  ADD CONSTRAINT credit_grants_source_check
  CHECK (source IN ('monthly', 'weekly', 'manual', 'trial', 'bonus', 'refund', 'exchange'));

-- ٣) المنح تصبح حسب فترة الباقة:
--    - free (أو بلا entitlement): منحة شهرية كما هي — مرجع `monthly:<user>:<YYYY-MM>`
--      ونافذة إعادة المحاولة في cron يومية لكن idempotent بالمرجع.
--    - باقات مدفوعة: منحة **أسبوعية** — مرجع `weekly:<user>:<IYYY-Www>`
--      وتنتهي نهاية الأسبوع + 3 أيام سماح.
CREATE OR REPLACE FUNCTION public.grant_monthly_credits(p_user_id uuid)
 RETURNS TABLE(granted boolean, grant_id uuid, amount integer, expires_at timestamptz, reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_plan_key text;
  v_credits int;
  v_period text;        -- 'monthly' | 'weekly'
  v_grant_ref text;
  v_grant_id uuid;
  v_expires_at timestamptz;
BEGIN
  -- 🚧 P0-167: مسار مالي — service_role حصريًا
  IF coalesce((auth.jwt()->>'role'),'') <> 'service_role' THEN
    RAISE EXCEPTION 'grant_monthly_credits: forbidden (service_role only)';
  END IF;

  SELECT e.value INTO v_plan_key
  FROM public.entitlements e
  WHERE e.user_id = p_user_id
    AND e.kind = 'plan'
    AND (e.expires_at IS NULL OR e.expires_at > now())
  ORDER BY e.expires_at DESC NULLS LAST
  LIMIT 1;

  IF v_plan_key IS NULL OR v_plan_key = 'free' THEN
    v_plan_key := 'free';
    v_period := 'monthly';
  ELSE
    v_period := 'weekly';
  END IF;

  SELECT credits_monthly INTO v_credits
  FROM public.subscription_plans WHERE plan_key = v_plan_key;

  IF v_credits IS NULL OR v_credits <= 0 THEN
    RETURN QUERY SELECT false, NULL::uuid, 0, NULL::timestamptz, 'no_credits_for_plan'::text;
    RETURN;
  END IF;

  IF v_period = 'weekly' THEN
    v_grant_ref := 'weekly:' || p_user_id::text || ':' || to_char(now(), 'IYYY-"W"IW');
    -- نهاية الأسبوع (الاثنين القادم) + 3 أيام سماح
    v_expires_at := date_trunc('week', now()) + interval '10 days';
  ELSE
    v_grant_ref := 'monthly:' || p_user_id::text || ':' || to_char(now(), 'YYYY-MM');
    v_expires_at := date_trunc('month', now()) + interval '1 month' + interval '3 days';
  END IF;

  INSERT INTO public.credit_grants
    (user_id, amount, source, grant_ref, expires_at, notes)
  VALUES
    (p_user_id, v_credits, v_period, v_grant_ref, v_expires_at,
     v_period || ' grant for ' || (CASE WHEN v_period = 'weekly'
        THEN to_char(now(), 'IYYY-"W"IW') ELSE to_char(now(), 'YYYY-MM') END)
        || ' (' || v_plan_key || ')')
  ON CONFLICT (grant_ref) DO NOTHING
  RETURNING id INTO v_grant_id;

  IF v_grant_id IS NULL THEN
    SELECT id INTO v_grant_id FROM public.credit_grants WHERE grant_ref = v_grant_ref;
    RETURN QUERY SELECT false, v_grant_id, 0, NULL::timestamptz, 'already_granted_this_period'::text;
    RETURN;
  END IF;

  INSERT INTO public.ai_credit_ledger
    (user_id, reason, delta, ref_id, metadata)
  VALUES
    (p_user_id, v_period || '_grant', v_credits, v_grant_ref,
     jsonb_build_object('grant_id', v_grant_id, 'plan_key', v_plan_key,
        'period', v_period, 'expires_at', v_expires_at));

  RETURN QUERY SELECT true, v_grant_id, v_credits, v_expires_at, 'granted'::text;
END;
$function$;

-- ٤) صلاحيات الدالة — نفس العقد الحي (service_role حصريًا)
REVOKE EXECUTE ON FUNCTION public.grant_monthly_credits(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_monthly_credits(uuid) TO service_role;
