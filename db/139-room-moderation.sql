-- =====================================================================
-- MAGICLY — Community C38: رقابة المساعد الأمني على غرف المذاكرة
-- تحذير أول مخالفة + تقييد 24 ساعة عند التكرار (رسايل/صور مخلة)
-- =====================================================================

create table if not exists public.community_violations (
  id               uuid        primary key default gen_random_uuid(),
  user_id          uuid        not null references auth.users(id) on delete cascade,
  target           text        not null default 'study_room',
  category         text        not null,
  warning_count    int         not null default 1,
  restricted_until timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index if not exists community_violations_user_target_idx
  on public.community_violations(user_id, target);

alter table public.community_violations enable row level security;
-- مافيش policies — كل الوصول عبر الـRPCs (security definer)
revoke all on public.community_violations from anon, authenticated, public;

-- تسجيل مخالفة: أول مرة = تحذير، التانية = تقييد 24 ساعة مع تصفير العدّاد
create or replace function public.register_room_violation(p_user_id uuid, p_category text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.community_violations;
begin
  if p_user_id is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;

  select * into v_row from public.community_violations
  where user_id = p_user_id and target = 'study_room';

  -- لو فيه تقييد شغّال — منع كامل
  if v_row.restricted_until is not null and v_row.restricted_until > now() then
    return jsonb_build_object('ok', true, 'action', 'blocked', 'until', v_row.restricted_until);
  end if;

  if v_row.id is null or v_row.warning_count = 0 then
    -- أول مخالفة (أو بعد انقضاء التقييد) = تحذير
    insert into public.community_violations (user_id, target, category, warning_count, restricted_until)
    values (p_user_id, 'study_room', p_category, 1, null)
    on conflict (user_id, target) do update set
      category = excluded.category,
      warning_count = 1,
      restricted_until = null,
      updated_at = now();
    return jsonb_build_object('ok', true, 'action', 'warning', 'count', 1);
  end if;

  -- التكرار = تقييد 24 ساعة + تصفير العدّاد
  update public.community_violations set
    category = p_category,
    warning_count = 0,
    restricted_until = now() + interval '1 day',
    updated_at = now()
  where user_id = p_user_id and target = 'study_room';
  return jsonb_build_object('ok', true, 'action', 'restricted', 'until', now() + interval '1 day');
end;
$$;

-- فحص التقييد قبل أي رسالة/وسائط
create or replace function public.check_room_restriction(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.community_violations;
begin
  select * into v_row from public.community_violations
  where user_id = p_user_id and target = 'study_room';
  if v_row.id is not null and v_row.restricted_until is not null and v_row.restricted_until > now() then
    return jsonb_build_object('allowed', false, 'until', v_row.restricted_until);
  end if;
  return jsonb_build_object('allowed', true);
end;
$$;

revoke all on function public.register_room_violation(uuid, text) from public;
grant execute on function public.register_room_violation(uuid, text) to authenticated;
revoke all on function public.check_room_restriction(uuid) from public;
grant execute on function public.check_room_restriction(uuid) to authenticated;
