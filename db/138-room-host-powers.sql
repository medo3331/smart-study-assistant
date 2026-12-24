-- =====================================================================
-- MAGICLY — Community C37: صلاحيات المضيف + حفظ سجل وملفات الغرف
-- جدول حظر + RPCs (طرد/رفع حظر/إضافة عضو بالكود/تعديل إعدادات) — للمضيف فقط
-- =====================================================================

-- ── حظر أعضاء الغرفة ────────────────────────────────────────────────
create table if not exists public.study_room_bans (
  room_id   uuid        not null references public.study_rooms(id) on delete cascade,
  user_id   uuid        not null references auth.users(id) on delete cascade,
  banned_by uuid        not null references auth.users(id),
  reason    text,
  banned_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

alter table public.study_room_bans enable row level security;

drop policy if exists "bans_select_authed" on public.study_room_bans;
create policy "bans_select_authed" on public.study_room_bans
  for select to authenticated using (true);
-- الكتابة عبر الـRPCs فقط (مافيش policies للإدراج/الحذف)

-- ── الطرد: المضيف فقط — حذف العضوية + حظر من الرجوع ─────────────────
create or replace function public.kick_room_member(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me   uuid := auth.uid();
  v_room public.study_rooms;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  select * into v_room from public.study_rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_room.host_id <> v_me then
    return jsonb_build_object('ok', false, 'code', 'host_only');
  end if;
  if p_user_id = v_me then
    return jsonb_build_object('ok', false, 'code', 'cant_kick_self');
  end if;
  delete from public.study_room_members where room_id = p_room_id and user_id = p_user_id;
  insert into public.study_room_bans (room_id, user_id, banned_by)
  values (p_room_id, p_user_id, v_me)
  on conflict (room_id, user_id) do update set banned_by = excluded.banned_by, banned_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- ── رفع الحظر: المضيف فقط ───────────────────────────────────────────
create or replace function public.unban_room_member(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  if not exists (select 1 from public.study_rooms where id = p_room_id and host_id = v_me) then
    return jsonb_build_object('ok', false, 'code', 'host_only');
  end if;
  delete from public.study_room_bans where room_id = p_room_id and user_id = p_user_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ── إضافة عضو بالكود (MAG-XXX-XXXX): المضيف فقط ─────────────────────
create or replace function public.add_room_member_by_code(p_room_id uuid, p_user_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me      uuid := auth.uid();
  v_room    public.study_rooms;
  v_user    uuid;
  v_count   int;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  select * into v_room from public.study_rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_room.host_id <> v_me then
    return jsonb_build_object('ok', false, 'code', 'host_only');
  end if;
  select id into v_user from public.profiles where public_user_code = upper(btrim(p_user_code)) limit 1;
  if v_user is null then
    return jsonb_build_object('ok', false, 'code', 'user_not_found');
  end if;
  if exists (select 1 from public.study_room_members where room_id = p_room_id and user_id = v_user) then
    return jsonb_build_object('ok', false, 'code', 'already_member');
  end if;
  if exists (select 1 from public.study_room_bans where room_id = p_room_id and user_id = v_user) then
    return jsonb_build_object('ok', false, 'code', 'banned');
  end if;
  if v_room.status <> 'open' then
    return jsonb_build_object('ok', false, 'code', 'room_closed');
  end if;
  select count(*) into v_count from public.study_room_members where room_id = p_room_id;
  if v_count >= v_room.max_members then
    return jsonb_build_object('ok', false, 'code', 'room_full');
  end if;
  insert into public.study_room_members (room_id, user_id) values (p_room_id, v_user);
  return jsonb_build_object('ok', true, 'user_id', v_user);
end;
$$;

-- ── تعديل إعدادات الغرفة: المضيف فقط ────────────────────────────────
create or replace function public.update_room_settings(
  p_room_id    uuid,
  p_name       text,
  p_subject    text,
  p_category   text,
  p_mode       text,
  p_max_members int
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me   uuid := auth.uid();
  v_room public.study_rooms;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  select * into v_room from public.study_rooms where id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_room.host_id <> v_me then
    return jsonb_build_object('ok', false, 'code', 'host_only');
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60 then
    return jsonb_build_object('ok', false, 'code', 'invalid_name');
  end if;
  if p_subject is not null and char_length(btrim(p_subject)) > 40 then
    return jsonb_build_object('ok', false, 'code', 'invalid_subject');
  end if;
  if p_mode not in ('silent','questions','challenge') then
    return jsonb_build_object('ok', false, 'code', 'invalid_mode');
  end if;
  if p_max_members not between 2 and 50 then
    return jsonb_build_object('ok', false, 'code', 'invalid_max');
  end if;
  update public.study_rooms set
    name = btrim(p_name),
    subject = nullif(btrim(coalesce(p_subject, '')), ''),
    category = coalesce(p_category, category),
    mode = p_mode,
    max_members = p_max_members
  where id = p_room_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ── فحص الحظر في مسارَي الانضمام ────────────────────────────────────
create or replace function public.join_study_room(p_room_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me     uuid := auth.uid();
  v_room   public.study_rooms;
  v_count  int;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  if exists (select 1 from public.study_room_bans where room_id = p_room_id and user_id = v_me) then
    return jsonb_build_object('ok', false, 'code', 'banned');
  end if;
  select * into v_room from public.study_rooms where id = p_room_id and status = 'open';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if exists (select 1 from public.study_room_members where room_id = p_room_id and user_id = v_me) then
    update public.study_room_members set last_seen_at = now()
    where room_id = p_room_id and user_id = v_me;
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  select count(*) into v_count from public.study_room_members where room_id = p_room_id;
  if v_count >= v_room.max_members then
    return jsonb_build_object('ok', false, 'code', 'room_full');
  end if;
  insert into public.study_room_members (room_id, user_id) values (p_room_id, v_me);
  return jsonb_build_object('ok', true, 'already', false);
end;
$$;

create or replace function public.join_study_room_by_code(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me     uuid := auth.uid();
  v_room   public.study_rooms;
  v_count  int;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  select * into v_room from public.study_rooms
  where invite_code = upper(btrim(p_code)) and status = 'open';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if exists (select 1 from public.study_room_bans where room_id = v_room.id and user_id = v_me) then
    return jsonb_build_object('ok', false, 'code', 'banned');
  end if;
  if exists (select 1 from public.study_room_members where room_id = v_room.id and user_id = v_me) then
    update public.study_room_members set last_seen_at = now()
    where room_id = v_room.id and user_id = v_me;
    return jsonb_build_object('ok', true, 'room_id', v_room.id, 'already', true);
  end if;
  select count(*) into v_count from public.study_room_members where room_id = v_room.id;
  if v_count >= v_room.max_members then
    return jsonb_build_object('ok', false, 'code', 'room_full');
  end if;
  insert into public.study_room_members (room_id, user_id) values (v_room.id, v_me);
  return jsonb_build_object('ok', true, 'room_id', v_room.id, 'already', false);
end;
$$;

revoke all on function public.kick_room_member(uuid, uuid) from public;
grant execute on function public.kick_room_member(uuid, uuid) to authenticated;
revoke all on function public.unban_room_member(uuid, uuid) from public;
grant execute on function public.unban_room_member(uuid, uuid) to authenticated;
revoke all on function public.add_room_member_by_code(uuid, text) from public;
grant execute on function public.add_room_member_by_code(uuid, text) to authenticated;
revoke all on function public.update_room_settings(uuid, text, text, text, text, int) from public;
grant execute on function public.update_room_settings(uuid, text, text, text, text, int) to authenticated;
revoke all on function public.join_study_room(uuid) from public;
grant execute on function public.join_study_room(uuid) to authenticated;
revoke all on function public.join_study_room_by_code(text) from public;
grant execute on function public.join_study_room_by_code(text) to authenticated;
