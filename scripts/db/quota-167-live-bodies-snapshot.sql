CREATE OR REPLACE FUNCTION public.consume_service_quota(p_user_id uuid, p_service text, p_limit integer)
 RETURNS TABLE(allowed boolean, used integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_used int;
begin
  if p_user_id is null or p_service is null or btrim(p_service) = '' then
    raise exception 'consume_service_quota: p_user_id and p_service required';
  end if;
  if p_limit is null or p_limit < 0 then
    raise exception 'consume_service_quota: p_limit must be >= 0';
  end if;
  if auth.uid() is not null and auth.uid() != p_user_id and coalesce((auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'consume_service_quota: forbidden';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user_id::text || ':' || p_service || ':' || v_day::text)::bigint);

  insert into public.ai_service_usage_daily (user_id, service, day, used)
  values (p_user_id, p_service, v_day, 0)
  on conflict (user_id, service, day) do nothing;

  -- ⚠️ **`t.used` مش `used`** — الـ OUT parameter اسمه `used` فبيبقى
  --    الـ column reference غامض. من غير التأهيل: الـ SELECT بيرجّع NULL
  --    (الـ variable بدل الـ column) ⇒ الحد مش بيتطبَّق، والـ UPDATE
  --    بيرمي 42702.
  select t.used into v_used
  from public.ai_service_usage_daily t
  where t.user_id = p_user_id and t.service = p_service and t.day = v_day
  for update;

  if v_used is null then
    v_used := 0;
  end if;

  if v_used >= p_limit then
    return query select false::boolean, v_used::int;
    return;
  end if;

  update public.ai_service_usage_daily t
  set used = t.used + 1, updated_at = now()
  where t.user_id = p_user_id and t.service = p_service and t.day = v_day
  returning t.used into v_used;

  return query select true::boolean, v_used::int;
end;
$function$


CREATE OR REPLACE FUNCTION public.grant_monthly_credits(p_user_id uuid)
 RETURNS TABLE(granted boolean, grant_id uuid, amount integer, expires_at timestamp with time zone, reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_plan_key text;
  v_credits int;
  v_month_key text;
  v_grant_ref text;
  v_grant_id uuid;
  v_expires_at timestamptz;
BEGIN
  SELECT e.value INTO v_plan_key
  FROM public.entitlements e
  WHERE e.user_id = p_user_id
    AND e.kind = 'plan'
    AND (e.expires_at IS NULL OR e.expires_at > now())
  ORDER BY e.expires_at DESC NULLS LAST
  LIMIT 1;

  IF v_plan_key IS NULL THEN
    v_plan_key := 'free';
  END IF;

  SELECT credits_monthly INTO v_credits
  FROM public.subscription_plans WHERE plan_key = v_plan_key;

  IF v_credits IS NULL OR v_credits <= 0 THEN
    RETURN QUERY SELECT false, NULL::uuid, 0, NULL::timestamptz, 'no_credits_for_plan'::text;
    RETURN;
  END IF;

  v_month_key := to_char(now(), 'YYYY-MM');
  v_grant_ref := 'monthly:' || p_user_id::text || ':' || v_month_key;
  v_expires_at := date_trunc('month', now()) + interval '1 month' + interval '3 days';

  INSERT INTO public.credit_grants
    (user_id, amount, source, grant_ref, expires_at, notes)
  VALUES
    (p_user_id, v_credits, 'monthly', v_grant_ref, v_expires_at,
     'Monthly grant for ' || v_month_key || ' (' || v_plan_key || ')')
  ON CONFLICT (grant_ref) DO NOTHING
  RETURNING id INTO v_grant_id;

  IF v_grant_id IS NULL THEN
    SELECT id INTO v_grant_id FROM public.credit_grants WHERE grant_ref = v_grant_ref;
    RETURN QUERY SELECT false, v_grant_id, 0, NULL::timestamptz, 'already_granted_this_month'::text;
    RETURN;
  END IF;

  INSERT INTO public.ai_credit_ledger
    (user_id, reason, delta, ref_id, metadata)
  VALUES
    (p_user_id, 'monthly_grant', v_credits, v_grant_ref,
     jsonb_build_object('grant_id', v_grant_id, 'plan_key', v_plan_key, 'month_key', v_month_key, 'expires_at', v_expires_at));

  RETURN QUERY SELECT true, v_grant_id, v_credits, v_expires_at, 'granted'::text;
END;
$function$


CREATE OR REPLACE FUNCTION public.peek_service_quota(p_user_id uuid, p_service text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_used int;
begin
  if p_user_id is null or p_service is null then
    return 0;
  end if;
  select used into v_used
  from public.ai_service_usage_daily
  where user_id = p_user_id and service = p_service and day = v_day;
  return coalesce(v_used, 0);
end;
$function$


CREATE OR REPLACE FUNCTION public.refund_service_quota(p_user_id uuid, p_service text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_day date := (now() at time zone 'utc')::date;
begin
  if p_user_id is null or p_service is null or btrim(p_service) = '' then
    return;
  end if;
  if auth.uid() is not null and auth.uid() != p_user_id and coalesce((auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'refund_service_quota: forbidden';
  end if;
  update public.ai_service_usage_daily
  set used = greatest(used - 1, 0), updated_at = now()
  where user_id = p_user_id and service = p_service and day = v_day;
end;
$function$
