-- ============================================================================
-- 20261230000000 — نافذة رسايل الشات حسب الباقة (tier-based rolling window)
-- 🔴 تحديث أرقام 2026-12-30 (قرار منتج): ultra 350 · pro 200 · basic 100 · free 50
--    (كان: ultra 500 · pro 200 · basic 150 · free 100 في db/181).
--    مصدر الحقيقة في الكود: lib/plans/plan-features.ts (CHAT_WINDOW_LIMITS)
--    و lib/ai/chat-usage.ts (chatRollingLimitForTier) — يجب بقاء الأرقام متطابقة.
-- ============================================================================
-- 🔴 قبل: الحد ثابت 100 رسالة/5 ساعات لكل الباقات (constant في الدالتين).
-- ✅ بعد: ultra 350 · pro 200 · basic 100 · free 50 — من entitlements مباشرة
--    (security definer ⇒ قراءة الجدول مباشرة بدون has_entitlement اللي بيرفع
--    استثناء مع service_role). أي فشل قراءة ⇒ 50 (الافتراضي، fail-safe).
--
-- الدالتان نسخة حرفية من db/chat-message-limits.sql مع تغيير تحديد v_limit
-- فقط (constant ⇒ variable بالباقة). نفس التوقيعات والمنح والمنطق.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- consume_chat_message_slot — حجز شغلة رسالة ذرياً
-- ----------------------------------------------------------------------------
create or replace function public.consume_chat_message_slot(
  p_user_id uuid,
  p_idempotency_key text default null
)
returns table (
  allowed boolean,
  used int,
  limit_count int,
  remaining int,
  reset_at timestamptz,
  message_id uuid,
  already_consumed boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window constant interval := interval '5 hours';
  v_limit int := 50;
  v_now timestamptz := (now() at time zone 'utc');
  v_used int := 0;
  v_oldest timestamptz;
  v_existing uuid;
begin
  if p_user_id is null then
    raise exception 'consume_chat_message_slot: p_user_id required';
  end if;
  if coalesce(auth.uid()::text, '') <> p_user_id::text
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'consume_chat_message_slot: forbidden';
  end if;

  -- 💬 الحد حسب الباقة — قراءة مباشرة من entitlements (آمنة داخل security definer).
  --    ultra 350 · pro/premium/premium-ai 200 · basic 100 · free 50.
  begin
    select case
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'plan' and e.value = 'ultra'
          and (e.expires_at is null or e.expires_at > now())
      ) then 350
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'plan' and e.value in ('pro', 'premium')
          and (e.expires_at is null or e.expires_at > now())
      ) then 200
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'feature' and e.value = 'premium-ai'
          and (e.expires_at is null or e.expires_at > now())
      ) then 200
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'plan' and e.value = 'basic'
          and (e.expires_at is null or e.expires_at > now())
      ) then 100
      else 50
    end into v_limit;
  exception when others then
    v_limit := 50; -- fail-safe: تعذر القراءة ⇒ الحد الافتراضي
  end;

  -- تسلسل العمليات لكل مستخدم: فحص النافذة + الإدراج ذريّان معًا.
  perform pg_advisory_xact_lock(hashtextextended('chat_slot:' || p_user_id::text, 0));

  -- Idempotency: نفس المفتاح ⇒ لا شغلة ثانية، ويرجع الوضع الحالي.
  if p_idempotency_key is not null and btrim(p_idempotency_key) <> '' then
    select id into v_existing
    from public.chat_message_events
    where user_id = p_user_id and idempotency_key = p_idempotency_key
    limit 1;
    if v_existing is not null then
      select count(*)::int, min(created_at) into v_used, v_oldest
      from public.chat_message_events
      where user_id = p_user_id and created_at > v_now - v_window;
      return query select
        true::boolean,
        v_used,
        v_limit,
        greatest(v_limit - v_used, 0),
        coalesce(v_oldest, v_now) + v_window,
        v_existing,
        true::boolean;
      return;
    end if;
  end if;

  -- النافذة المنزلقة: العد + أقدم حدث داخلها (UTC).
  select count(*)::int, min(created_at) into v_used, v_oldest
  from public.chat_message_events
  where user_id = p_user_id and created_at > v_now - v_window;

  if v_used >= v_limit then
    -- الحد بلغ: الشغلة القادمة تتاح عندما تخرج أقدم رسالة من النافذة.
    return query select
      false::boolean,
      v_used,
      v_limit,
      0,
      v_oldest + v_window,
      null::uuid,
      false::boolean;
    return;
  end if;

  insert into public.chat_message_events (user_id, idempotency_key)
  values (p_user_id, nullif(btrim(coalesce(p_idempotency_key, '')), ''))
  returning id into v_existing;

  -- تتبع يومي (تقارير فقط): رسالة مقبولة اليوم.
  insert into public.chat_usage_daily as d (user_id, day, messages)
  values (p_user_id, v_now::date, 1)
  on conflict (user_id, day) do update
    set messages = d.messages + 1,
        updated_at = v_now;

  return query select
    true::boolean,
    v_used + 1,
    v_limit,
    v_limit - v_used - 1,
    v_now + v_window,
    v_existing,
    false::boolean;
end;
$$;

-- ----------------------------------------------------------------------------
-- get_chat_usage_status — حالة الاستخدام (نفس الحد حسب الباقة)
-- ----------------------------------------------------------------------------
create or replace function public.get_chat_usage_status(p_user_id uuid)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window constant interval := interval '5 hours';
  v_limit int := 50;
  v_now timestamptz := (now() at time zone 'utc');
  v_used int;
  v_oldest timestamptz;
  v_daily record;
begin
  if coalesce(auth.uid()::text, '') <> p_user_id::text
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'get_chat_usage_status: forbidden';
  end if;

  -- 💬 نفس الحد حسب الباقة (نفس منطق consume_chat_message_slot).
  begin
    select case
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'plan' and e.value = 'ultra'
          and (e.expires_at is null or e.expires_at > now())
      ) then 350
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'plan' and e.value in ('pro', 'premium')
          and (e.expires_at is null or e.expires_at > now())
      ) then 200
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'feature' and e.value = 'premium-ai'
          and (e.expires_at is null or e.expires_at > now())
      ) then 200
      when exists (
        select 1 from public.entitlements e
        where e.user_id = p_user_id and e.kind = 'plan' and e.value = 'basic'
          and (e.expires_at is null or e.expires_at > now())
      ) then 100
      else 50
    end into v_limit;
  exception when others then
    v_limit := 50;
  end;

  select count(*)::int, min(created_at) into v_used, v_oldest
  from public.chat_message_events
  where user_id = p_user_id and created_at > v_now - v_window;

  select * into v_daily from public.chat_usage_daily
  where user_id = p_user_id and day = v_now::date;

  return json_build_object(
    'rolling', json_build_object(
      'limit', v_limit,
      'windowHours', 5,
      'used', v_used,
      'remaining', greatest(v_limit - v_used, 0),
      'resetAt', to_char(
        case
          when v_used > 0 then v_oldest + v_window
          else v_now + v_window
        end at time zone 'utc',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      )
    ),
    'daily', json_build_object(
      'day', to_char(v_now at time zone 'utc', 'YYYY-MM-DD'),
      'messages', coalesce(v_daily.messages, 0),
      'creditsConsumed', coalesce(v_daily.credits_consumed, 0),
      'creditsRefunded', coalesce(v_daily.credits_refunded, 0),
      'providerCostUsd', v_daily.provider_cost_usd,
      'providerCostKnown', coalesce(v_daily.provider_cost_known, false),
      'inputTokens', coalesce(v_daily.input_tokens, 0),
      'outputTokens', coalesce(v_daily.output_tokens, 0),
      'byModel', coalesce(v_daily.by_model, '{}'::jsonb),
      'resetAt', to_char(
        ((v_now at time zone 'utc')::date + interval '1 day') at time zone 'utc',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      )
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- صلاحيات التنفيذ — نفس منح db/chat-message-limits.sql حرفيًا
-- ----------------------------------------------------------------------------
revoke execute on function public.consume_chat_message_slot(uuid, text) from public, anon;
revoke execute on function public.get_chat_usage_status(uuid) from public, anon;

grant execute on function public.consume_chat_message_slot(uuid, text) to authenticated, service_role;
grant execute on function public.get_chat_usage_status(uuid) to authenticated, service_role;
