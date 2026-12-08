-- ============================================================================
-- MAGICLY — Chat Message Rolling Limit + Daily Usage Tracking
-- التاريخ: 2026-11-18
--
-- ⚠️ **ملف تهجير محلي فقط — لا يُنفَّذ على أي قاعدة بيانات حقيقية**
--    (production/staging) قبل مراجعة وموافقة صريحة من المالك.
--
-- السياسة (قرار منتج ملزم):
--   1) وصول الشات مصدره محفظة Credits الموحدة — **ليس** الاشتراك ولا
--      كوتة الرسايل القديمة (consume_subscription_quota / subscription_quotas).
--      هذه الجداول والدوال القديمة تبقى لمسارات أخرى ولا تُمس هنا.
--   2) حد عُنفة (anti-abuse) حاسم على السيرفر: 100 رسالة شات لكل مستخدم
--      داخل أي نافذة منزلقة مدتها 5 ساعات — **ليس** حصة دفع. المستخدم اللي
--      معاه كريدتس كفاية بيوصل للحد ده بس بعد 100 رسالة فعلية مقبولة.
--   3) تتبع استخدام يومي (تقارير فقط): رسايل مقبولة، كريدتس مستهلكة،
--      تكلفة مزوّد معروفة، توكنز لكل موديل. حدود اليوم مبنية على مفتاح
--      التاريخ UTC — **الإعادة اليومية لا تمس المحفظة ولا دفتر ai_credit_ledger
--      إطلاقًا** (كل صف يوم مستقل؛ لا يوجد أي upsert على محفظة).
--
-- دورة حياة الرسالة "المقبولة" (accepted):
--   auth ⇒ حد الانفجار (20/دقيقة) ⇒ فلترة الصلاحيات (entitlement) ⇒
--   consume_chat_message_slot (شغلة ذرية) ⇒ reserve_ai_credit (المحفظة) ⇒
--   تنفيذ المزوّد ⇒ تسوية + bump_chat_daily_usage.
--   فشل المزوّد ⇒ استرجاع الكريدت + refund_chat_message_slot (مرة واحدة).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) أحداث رسايل الشات — مصدر عدّ النافذة المنزلقة
--    صف واحد لكل رسالة مقبولة. الحذف فقط عبر refund_chat_message_slot.
-- ----------------------------------------------------------------------------
create table if not exists public.chat_message_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text,
  created_at timestamptz not null default (now() at time zone 'utc')
);

create index if not exists chat_message_events_user_created_idx
  on public.chat_message_events (user_id, created_at);

-- Idempotency: نفس المفتاح لنفس المستخدم ⇒ رسالة واحدة (منع العد المزدوج
-- عند إعادة المحاولة أو تكرار الطلب المتزامن).
create unique index if not exists chat_message_events_user_idem_idx
  on public.chat_message_events (user_id, idempotency_key)
  where idempotency_key is not null;

-- ----------------------------------------------------------------------------
-- 2) التتبع اليومي — تقارير فقط، بلا أي علاقة بالمحفظة
--    مفتاح اليوم = تاريخ UTC ((now() at time zone 'utc')::date) — نفس حدّ
--    إعادة الكوتا القديمة. لا سياسة RLS للقراءة العامة.
-- ----------------------------------------------------------------------------
create table if not exists public.chat_usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  messages bigint not null default 0,
  credits_consumed numeric(12,4) not null default 0,
  credits_refunded numeric(12,4) not null default 0,
  provider_cost_usd numeric(14,8),
  provider_cost_known boolean not null default false,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  by_model jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default (now() at time zone 'utc'),
  primary key (user_id, day)
);

-- RLS: الجداول تشغيلية داخلية (service_role / security definer فقط).
alter table public.chat_message_events enable row level security;
alter table public.chat_usage_daily enable row level security;
-- ملاحظة: لا سياسات — الوصول يتم حصراً عبر الدوال security definer أدناه
-- (التي تتحقق auth.uid() = p_user_id أو service_role) أو عبر service_role.

-- ----------------------------------------------------------------------------
-- 3) RPC: consume_chat_message_slot — حجز شغلة رسالة ذرياً
--    العد + الإدراج داخل قفل استشاري لكل مستخدم ⇒ آمن للتزامن
--    (طلبان متزامنان لا يعبران الحد ولا يستهلكان شغلتين بنفس المفتاح).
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
  v_limit constant int := 100;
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
-- 4) RPC: refund_chat_message_slot — استرجاع شغلة عند فشل المزوّد
--    Idempotent بطبيعته (حذف صف واحد) — الاستدعاء المكرر لا يخصم مرتين.
--    لا يمس المحفظة — الشغلة ليست كريدت.
-- ----------------------------------------------------------------------------
create or replace function public.refund_chat_message_slot(
  p_user_id uuid,
  p_message_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := (now() at time zone 'utc');
  v_day date;
  v_deleted int;
begin
  if p_user_id is null or p_message_id is null then
    return false;
  end if;
  if coalesce(auth.uid()::text, '') <> p_user_id::text
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'refund_chat_message_slot: forbidden';
  end if;

  select (created_at at time zone 'utc')::date into v_day
  from public.chat_message_events
  where id = p_message_id and user_id = p_user_id;

  delete from public.chat_message_events
  where id = p_message_id and user_id = p_user_id;
  get diagnostics v_deleted = row_count;

  -- إن حُذف صف من عدّاد اليوم ⇒ نقص رسائل اليوم (تقارير فقط — لا يمس المحفظة).
  if v_deleted > 0 and v_day is not null then
    update public.chat_usage_daily as d
    set messages = greatest(d.messages - 1, 0),
        updated_at = v_now
    where d.user_id = p_user_id and d.day = v_day;
  end if;

  return v_deleted > 0;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5) RPC: bump_chat_daily_usage — تجميع يومي بعد التسوية
--    الكريدتس المستهلكة من الحجز/التسوية، وتكلفة المزوّد الفعلية إن عُرفت.
--    التكلفة غير المعروفة تبقى غير معروفة (provider_cost_known=false) — لا صفر.
-- ----------------------------------------------------------------------------
create or replace function public.bump_chat_daily_usage(
  p_user_id uuid,
  p_model text,
  p_credits_consumed numeric default 0,
  p_credits_refunded numeric default 0,
  p_provider_cost_usd numeric default null,
  p_provider_cost_known boolean default false,
  p_input_tokens bigint default 0,
  p_output_tokens bigint default 0
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := (now() at time zone 'utc');
  v_day date := v_now::date;
  v_model text := coalesce(nullif(btrim(coalesce(p_model, '')), ''), 'unknown');
begin
  if p_user_id is null then
    return;
  end if;
  if coalesce(auth.uid()::text, '') <> p_user_id::text
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'bump_chat_daily_usage: forbidden';
  end if;

  insert into public.chat_usage_daily as d (
    user_id, day, messages, credits_consumed, credits_refunded,
    provider_cost_usd, provider_cost_known, input_tokens, output_tokens, by_model
  )
  values (
    p_user_id, v_day, 0,
    greatest(coalesce(p_credits_consumed, 0), 0),
    greatest(coalesce(p_credits_refunded, 0), 0),
    p_provider_cost_usd, coalesce(p_provider_cost_known, false),
    greatest(coalesce(p_input_tokens, 0), 0),
    greatest(coalesce(p_output_tokens, 0), 0),
    jsonb_build_object(
      v_model,
      jsonb_build_object(
        'messages', 1,
        'credits', greatest(coalesce(p_credits_consumed, 0), 0),
        'input_tokens', greatest(coalesce(p_input_tokens, 0), 0),
        'output_tokens', greatest(coalesce(p_output_tokens, 0), 0),
        'provider_cost_usd', p_provider_cost_usd
      )
    )
  )
  on conflict (user_id, day) do update set
    credits_consumed = d.credits_consumed + greatest(coalesce(p_credits_consumed, 0), 0),
    credits_refunded = d.credits_refunded + greatest(coalesce(p_credits_refunded, 0), 0),
    provider_cost_usd = case
      when p_provider_cost_known and p_provider_cost_usd is not null then
        coalesce(d.provider_cost_usd, 0) + p_provider_cost_usd
      else d.provider_cost_usd
    end,
    provider_cost_known = d.provider_cost_known or coalesce(p_provider_cost_known, false),
    input_tokens = d.input_tokens + greatest(coalesce(p_input_tokens, 0), 0),
    output_tokens = d.output_tokens + greatest(coalesce(p_output_tokens, 0), 0),
    by_model = jsonb_set(
      d.by_model,
      array[v_model],
      coalesce(d.by_model -> v_model, '{}'::jsonb) || jsonb_build_object(
        'messages', coalesce((d.by_model -> v_model ->> 'messages')::int, 0) + 1,
        'credits', coalesce((d.by_model -> v_model ->> 'credits')::numeric, 0) + greatest(coalesce(p_credits_consumed, 0), 0),
        'input_tokens', coalesce((d.by_model -> v_model ->> 'input_tokens')::bigint, 0) + greatest(coalesce(p_input_tokens, 0), 0),
        'output_tokens', coalesce((d.by_model -> v_model ->> 'output_tokens')::bigint, 0) + greatest(coalesce(p_output_tokens, 0), 0),
        'provider_cost_usd', case
          when p_provider_cost_known and p_provider_cost_usd is not null then
            coalesce((d.by_model -> v_model ->> 'provider_cost_usd')::numeric, 0) + p_provider_cost_usd
          else d.by_model -> v_model -> 'provider_cost_usd'
        end
      )
    ),
    updated_at = v_now;
end;
$$;

-- ----------------------------------------------------------------------------
-- 6) RPC: get_chat_usage_status — حالة النافذة المنزلقة + اليوم (للـ UI)
--    reset_at للنافذة = أقدم رسالة داخلها + 5 ساعات (UTC).
--    reset_at لليوم = منتصف الليل UTC التالي (حدّ الإعادة اليومي).
-- ----------------------------------------------------------------------------
create or replace function public.get_chat_usage_status(p_user_id uuid)
returns json
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window constant interval := interval '5 hours';
  v_limit constant int := 100;
  v_now timestamptz := (now() at time zone 'utc');
  v_used int;
  v_oldest timestamptz;
  v_daily record;
begin
  if coalesce(auth.uid()::text, '') <> p_user_id::text
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'get_chat_usage_status: forbidden';
  end if;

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
-- 7) صلاحيات تنفيذ الدوال — صريحة (مطلوبة لتدقيق الأمان)
--
-- مسار الاستدعاء الفعلي:
--   - راوتات الشات (/api/chat، /api/ai، /api/unified-ai) تستدعي الـ RPC
--     بعميل جلسة المستخدم ⇒ identity = authenticated (والدوال تتحقق داخليًا
--     auth.uid() = p_user_id).
--   - service_role مسموح للسيناريوهات الإدارية/الدورية المستقبلية.
--   - anon و PUBLIC ممنوعون: مافيش سبب مشروع لأي استدعاء بدون جلسة مستخدم.
--     (الإفتراضي في Postgres يمنح EXECUTE لـ PUBLIC — نلغيه صراحةً.)
-- ----------------------------------------------------------------------------
revoke execute on function public.consume_chat_message_slot(uuid, text) from public, anon;
revoke execute on function public.refund_chat_message_slot(uuid, uuid) from public, anon;
revoke execute on function public.bump_chat_daily_usage(uuid, text, numeric, numeric, numeric, boolean, bigint, bigint) from public, anon;
revoke execute on function public.get_chat_usage_status(uuid) from public, anon;

grant execute on function public.consume_chat_message_slot(uuid, text) to authenticated, service_role;
grant execute on function public.refund_chat_message_slot(uuid, uuid) to authenticated, service_role;
grant execute on function public.bump_chat_daily_usage(uuid, text, numeric, numeric, numeric, boolean, bigint, bigint) to authenticated, service_role;
grant execute on function public.get_chat_usage_status(uuid) to authenticated, service_role;
