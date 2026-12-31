-- Weekly free-provider quota per user and model.
-- The quota is separate from ai_credit_ledger: it never changes user credits.
-- Apply with the normal Supabase migration process; no live database is changed here.

create table if not exists public.weekly_model_quota_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  model_id text not null,
  week_start date not null,
  used_units bigint not null default 0 check (used_units >= 0),
  used_requests integer not null default 0 check (used_requests >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  provider_cost_usd numeric(14,8),
  provider_cost_known boolean not null default false,
  updated_at timestamptz not null default (now() at time zone 'UTC'),
  primary key (user_id, model_id, week_start)
);

create table if not exists public.weekly_model_quota_reservations (
  user_id uuid not null references auth.users(id) on delete cascade,
  model_id text not null,
  week_start date not null,
  idempotency_key text not null,
  estimated_units bigint not null check (estimated_units > 0),
  actual_units bigint check (actual_units >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  provider_cost_usd numeric(14,8),
  provider_cost_known boolean not null default false,
  status text not null default 'reserved' check (status in ('reserved', 'settled', 'refunded')),
  created_at timestamptz not null default (now() at time zone 'UTC'),
  settled_at timestamptz,
  refunded_at timestamptz,
  primary key (user_id, model_id, week_start, idempotency_key)
);

alter table public.weekly_model_quota_usage enable row level security;
alter table public.weekly_model_quota_reservations enable row level security;

-- Reserve estimated units and one request atomically.
-- Limits are supplied by the server policy, never by the browser.
create or replace function public.reserve_weekly_model_quota(
  p_user_id uuid,
  p_model_id text,
  p_idempotency_key text,
  p_estimated_units bigint,
  p_weekly_units_limit bigint,
  p_weekly_requests_limit integer
)
returns table (
  allowed boolean,
  used_units bigint,
  used_requests integer,
  remaining_units bigint,
  remaining_requests integer,
  reset_at timestamptz,
  already_reserved boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_week_start date := (date_trunc('week', now() at time zone 'UTC'))::date;
  v_reset_at timestamptz := ((v_week_start + interval '1 week') at time zone 'UTC');
  v_used_units bigint := 0;
  v_used_requests integer := 0;
  v_existing_status text;
begin
  if p_user_id is null or btrim(coalesce(p_model_id, '')) = '' then
    raise exception 'reserve_weekly_model_quota: user and model required';
  end if;
  if btrim(coalesce(p_idempotency_key, '')) = '' or length(p_idempotency_key) > 500 then
    raise exception 'reserve_weekly_model_quota: invalid idempotency key';
  end if;
  if p_estimated_units is null or p_estimated_units <= 0
     or p_weekly_units_limit is null or p_weekly_units_limit <= 0
     or p_weekly_requests_limit is null or p_weekly_requests_limit <= 0 then
    raise exception 'reserve_weekly_model_quota: invalid limits';
  end if;
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'reserve_weekly_model_quota: forbidden';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'weekly_model_quota:' || p_user_id::text || ':' || p_model_id || ':' || v_week_start::text,
    0
  ));

  -- A retry of the same logical attempt never consumes the quota twice.
  select r.status into v_existing_status
  from public.weekly_model_quota_reservations r
  where r.user_id = p_user_id
    and r.model_id = p_model_id
    and r.week_start = v_week_start
    and r.idempotency_key = p_idempotency_key;

  if found then
    select u.used_units, u.used_requests into v_used_units, v_used_requests
    from public.weekly_model_quota_usage u
    where u.user_id = p_user_id and u.model_id = p_model_id and u.week_start = v_week_start;
    if v_existing_status = 'refunded' then
      -- A refunded key is a tombstone, not permission to create a second
      -- reservation and bypass the quota with a delayed retry.
      return query select
        false::boolean,
        coalesce(v_used_units, 0),
        coalesce(v_used_requests, 0),
        0::bigint,
        0::integer,
        v_reset_at,
        true::boolean;
      return;
    end if;
    return query select
      true::boolean,
      coalesce(v_used_units, 0),
      coalesce(v_used_requests, 0),
      greatest(p_weekly_units_limit - coalesce(v_used_units, 0), 0),
      greatest(p_weekly_requests_limit - coalesce(v_used_requests, 0), 0),
      v_reset_at,
      true::boolean;
    return;
  end if;

  insert into public.weekly_model_quota_usage (user_id, model_id, week_start)
  values (p_user_id, p_model_id, v_week_start)
  on conflict (user_id, model_id, week_start) do nothing;

  select u.used_units, u.used_requests into v_used_units, v_used_requests
  from public.weekly_model_quota_usage u
  where u.user_id = p_user_id and u.model_id = p_model_id and u.week_start = v_week_start
  for update;

  if coalesce(v_used_requests, 0) >= p_weekly_requests_limit
     or coalesce(v_used_units, 0) + p_estimated_units > p_weekly_units_limit then
    return query select
      false::boolean,
      coalesce(v_used_units, 0),
      coalesce(v_used_requests, 0),
      0::bigint,
      0::integer,
      v_reset_at,
      false::boolean;
    return;
  end if;

  insert into public.weekly_model_quota_reservations (
    user_id, model_id, week_start, idempotency_key, estimated_units
  ) values (
    p_user_id, p_model_id, v_week_start, p_idempotency_key, p_estimated_units
  );

  update public.weekly_model_quota_usage u
  set used_units = u.used_units + p_estimated_units,
      used_requests = u.used_requests + 1,
      updated_at = now()
  where u.user_id = p_user_id and u.model_id = p_model_id and u.week_start = v_week_start;

  return query select
    true::boolean,
    v_used_units + p_estimated_units,
    v_used_requests + 1,
    greatest(p_weekly_units_limit - v_used_units - p_estimated_units, 0),
    greatest(p_weekly_requests_limit - v_used_requests - 1, 0),
    v_reset_at,
    false::boolean;
end;
$$;

-- Settle a reservation with actual provider usage. If usage is unavailable,
-- the server keeps the reserved estimate rather than inventing token counts.
create or replace function public.settle_weekly_model_quota(
  p_user_id uuid,
  p_model_id text,
  p_idempotency_key text,
  p_actual_units bigint default null,
  p_input_tokens bigint default 0,
  p_output_tokens bigint default 0,
  p_provider_cost_usd numeric default null,
  p_provider_cost_known boolean default false
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_week_start date := (date_trunc('week', now() at time zone 'UTC'))::date;
  v_reservation public.weekly_model_quota_reservations%rowtype;
  v_actual_units bigint;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'settle_weekly_model_quota: forbidden';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'weekly_model_quota:' || p_user_id::text || ':' || p_model_id || ':' || v_week_start::text,
    0
  ));

  select * into v_reservation
  from public.weekly_model_quota_reservations r
  where r.user_id = p_user_id
    and r.model_id = p_model_id
    and r.week_start = v_week_start
    and r.idempotency_key = p_idempotency_key
  for update;
  if not found or v_reservation.status in ('settled', 'refunded') then
    return;
  end if;

  v_actual_units := greatest(coalesce(p_actual_units, v_reservation.estimated_units), 0);

  update public.weekly_model_quota_usage u
  set used_units = greatest(u.used_units - v_reservation.estimated_units + v_actual_units, 0),
      input_tokens = u.input_tokens + greatest(coalesce(p_input_tokens, 0), 0),
      output_tokens = u.output_tokens + greatest(coalesce(p_output_tokens, 0), 0),
      provider_cost_usd = case
        when coalesce(p_provider_cost_known, false) and p_provider_cost_usd is not null
          then coalesce(u.provider_cost_usd, 0) + p_provider_cost_usd
        else u.provider_cost_usd
      end,
      provider_cost_known = u.provider_cost_known or coalesce(p_provider_cost_known, false),
      updated_at = now()
  where u.user_id = p_user_id and u.model_id = p_model_id and u.week_start = v_week_start;

  update public.weekly_model_quota_reservations r
  set status = 'settled',
      actual_units = v_actual_units,
      input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
      output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
      provider_cost_usd = case
        when coalesce(p_provider_cost_known, false) then p_provider_cost_usd
        else null
      end,
      provider_cost_known = coalesce(p_provider_cost_known, false),
      settled_at = now()
  where r.user_id = p_user_id
    and r.model_id = p_model_id
    and r.week_start = v_week_start
    and r.idempotency_key = p_idempotency_key;
end;
$$;

-- Refund both reserved and settled attempts. The row remains as a refunded
-- tombstone so repeated refunds are no-ops and the same key cannot bypass quota.
create or replace function public.refund_weekly_model_quota(
  p_user_id uuid,
  p_model_id text,
  p_idempotency_key text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_week_start date := (date_trunc('week', now() at time zone 'UTC'))::date;
  v_reservation public.weekly_model_quota_reservations%rowtype;
  v_units bigint;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'refund_weekly_model_quota: forbidden';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'weekly_model_quota:' || p_user_id::text || ':' || p_model_id || ':' || v_week_start::text,
    0
  ));

  select * into v_reservation
  from public.weekly_model_quota_reservations r
  where r.user_id = p_user_id
    and r.model_id = p_model_id
    and r.week_start = v_week_start
    and r.idempotency_key = p_idempotency_key
  for update;
  if not found or v_reservation.status = 'refunded' then
    return;
  end if;

  v_units := case
    when v_reservation.status = 'settled'
      then coalesce(v_reservation.actual_units, v_reservation.estimated_units)
    else v_reservation.estimated_units
  end;

  update public.weekly_model_quota_usage u
  set used_units = greatest(u.used_units - v_units, 0),
      used_requests = greatest(u.used_requests - 1, 0),
      input_tokens = greatest(u.input_tokens - v_reservation.input_tokens, 0),
      output_tokens = greatest(u.output_tokens - v_reservation.output_tokens, 0),
      provider_cost_usd = case
        when v_reservation.provider_cost_known and v_reservation.provider_cost_usd is not null
          then greatest(coalesce(u.provider_cost_usd, 0) - v_reservation.provider_cost_usd, 0)
        else u.provider_cost_usd
      end,
      updated_at = now()
  where u.user_id = p_user_id and u.model_id = p_model_id and u.week_start = v_week_start;

  update public.weekly_model_quota_reservations r
  set status = 'refunded',
      refunded_at = now()
  where r.user_id = p_user_id
    and r.model_id = p_model_id
    and r.week_start = v_week_start
    and r.idempotency_key = p_idempotency_key;
end;
$$;

revoke execute on function public.reserve_weekly_model_quota(uuid, text, text, bigint, bigint, integer) from public, anon, authenticated;
revoke execute on function public.settle_weekly_model_quota(uuid, text, text, bigint, bigint, bigint, numeric, boolean) from public, anon, authenticated;
revoke execute on function public.refund_weekly_model_quota(uuid, text, text) from public, anon, authenticated;

grant execute on function public.reserve_weekly_model_quota(uuid, text, text, bigint, bigint, integer) to service_role;
grant execute on function public.settle_weekly_model_quota(uuid, text, text, bigint, bigint, bigint, numeric, boolean) to service_role;
grant execute on function public.refund_weekly_model_quota(uuid, text, text) to service_role;
