-- ============================================================================
-- plan-periods.sql — الباقتين مع بعض (أسبوعي + شهري) + عروض يديرها الأدمن
-- ============================================================================
-- ١) جدول أسعار الفترات: لكل باقة صف أسبوعي وصف شهري، بحقول عرض/خصم
--    يعدّلها الأدمن من /admin (العروض اللي هيضيفها صاحب المنتج).
--    duration_days هو اللي يتكتب في purchase_requests.plan_duration_days
--    وبينتهي به entitlement.
-- ٢) حزم الكريدت: أعمدة عرض (original_price/discount_percentage/badge_ar)
--    زي باقات الاشتراك — الأدمن يضيف عرضًا والحزمة تعرضه في المتجر.
-- ٣) دالة المنح تقرأ فترة الاشتراك من entitlements.metadata->>'period'
--    (weekly/monthly — الافتراضي weekly للتوافق مع الموجود).
-- ============================================================================

-- ── ١) جدول أسعار الفترات ────────────────────────────────────────────────
create table if not exists public.plan_prices (
  plan_key            text not null,
  period              text not null check (period in ('weekly', 'monthly')),
  price               numeric(10,2) not null check (price >= 0),
  original_price      numeric(10,2),
  discount_percentage numeric(5,2),
  credits             int not null check (credits > 0),
  duration_days       int not null check (duration_days between 1 and 365),
  is_active           boolean not null default true,
  sort_order          int not null default 0,
  updated_at          timestamptz not null default now(),
  primary key (plan_key, period)
);

alter table public.plan_prices enable row level security;

drop policy if exists "plan_prices: public read" on public.plan_prices;
create policy "plan_prices: public read"
  on public.plan_prices for select
  using (true);

-- الكتابة للأدمن فقط (service_role + authenticated عبر server actions بعميل
-- الجلسة؟ لا — إدارة الأسعار عبر server actions بعميل service/admin).
revoke insert, update, delete on public.plan_prices from anon, authenticated;
grant insert, update, delete on public.plan_prices to service_role;

-- البذور: الأسبوعية الحالية + الشهرية (نفس اقتصاد ما قبل التحويل)
insert into public.plan_prices (plan_key, period, price, credits, duration_days, sort_order) values
  ('basic', 'weekly',  25.00,  25,  7, 1),
  ('pro',   'weekly',  50.00, 100,  7, 2),
  ('ultra', 'weekly', 100.00, 250,  7, 3),
  ('basic', 'monthly', 99.00, 100, 30, 4),
  ('pro',   'monthly', 199.00, 400, 30, 5),
  ('ultra', 'monthly', 399.00, 1000, 30, 6)
on conflict (plan_key, period) do nothing;

-- ── ٢) أعمدة العروض لحزم الكريدت ─────────────────────────────────────────
alter table public.credit_packs
  add column if not exists original_price numeric(10,2),
  add column if not exists discount_percentage numeric(5,2),
  add column if not exists badge_ar text;

alter table public.coin_packs
  add column if not exists original_price numeric(10,2),
  add column if not exists discount_percentage numeric(5,2),
  add column if not exists badge_ar text;

-- ── ٣) دالة المنح: تقرأ الفترة من metadata الـentitlement النشط ─────────
--    weekly (افتراضي) → منحة أسبوعية بمرجع `weekly:<user>:<أسبوع>`
--    monthly          → منحة شهرية بمرجع `monthly:<user>:<شهر>`
--    الكريدت من plan_prices حسب الفترة (fallback: subscription_plans).
CREATE OR REPLACE FUNCTION public.grant_monthly_credits(p_user_id uuid)
 RETURNS TABLE(granted boolean, grant_id uuid, amount integer, expires_at timestamptz, reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_plan_key text;
  v_period text;
  v_credits int;
  v_grant_ref text;
  v_grant_id uuid;
  v_expires_at timestamptz;
BEGIN
  -- 🚧 P0-167: مسار مالي — service_role حصريًا
  IF coalesce((auth.jwt()->>'role'),'') <> 'service_role' THEN
    RAISE EXCEPTION 'grant_monthly_credits: forbidden (service_role only)';
  END IF;

  SELECT e.value, coalesce(e.metadata->>'period', 'weekly') INTO v_plan_key, v_period
  FROM public.entitlements e
  WHERE e.user_id = p_user_id
    AND e.kind = 'plan'
    AND (e.expires_at IS NULL OR e.expires_at > now())
  ORDER BY e.expires_at DESC NULLS LAST
  LIMIT 1;

  IF v_plan_key IS NULL OR v_plan_key = 'free' THEN
    v_plan_key := 'free';
    v_period := 'monthly';
  END IF;
  IF v_period NOT IN ('weekly', 'monthly') THEN
    v_period := 'weekly';
  END IF;

  -- الكريدت من جدول الفترات أولًا، ثم fallback لعمود الخطة
  SELECT pp.credits INTO v_credits
  FROM public.plan_prices pp
  WHERE pp.plan_key = v_plan_key AND pp.period = v_period AND pp.is_active = true
  LIMIT 1;
  IF v_credits IS NULL THEN
    SELECT credits_monthly INTO v_credits
    FROM public.subscription_plans WHERE plan_key = v_plan_key;
  END IF;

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

REVOKE EXECUTE ON FUNCTION public.grant_monthly_credits(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_monthly_credits(uuid) TO service_role;
