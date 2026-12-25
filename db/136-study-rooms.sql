-- =====================================================================
-- MAGICLY — Community C34: غرف المذاكرة الحية (Study Rooms) — المرحلة 1
-- غرف تركيز بمؤقت بومودورو متزامن + عضوية + نبض حضور + شات داخل الغرفة
-- =====================================================================

-- ── الغرف ───────────────────────────────────────────────────────────
create table if not exists public.study_rooms (
  id          uuid        primary key default gen_random_uuid(),
  name        text        not null check (char_length(btrim(name)) between 1 and 60),
  subject     text        check (subject is null or char_length(btrim(subject)) between 1 and 40),
  mode        text        not null default 'silent' check (mode in ('silent','questions','challenge')),
  host_id     uuid        not null references auth.users(id) on delete cascade,
  max_members int         not null default 20 check (max_members between 2 and 50),
  status      text        not null default 'open' check (status in ('open','closed')),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz
);

-- ── العضوية + النبض + إحصاءات التركيز ───────────────────────────────
create table if not exists public.study_room_members (
  room_id            uuid        not null references public.study_rooms(id) on delete cascade,
  user_id            uuid        not null references auth.users(id) on delete cascade,
  joined_at          timestamptz not null default now(),
  last_seen_at       timestamptz not null default now(),
  focus_seconds      int         not null default 0,
  completed_sessions int         not null default 0,
  primary key (room_id, user_id)
);

-- ── جلسات البومودورو المتزامنة ──────────────────────────────────────
create table if not exists public.study_room_sessions (
  id               uuid        primary key default gen_random_uuid(),
  room_id          uuid        not null references public.study_rooms(id) on delete cascade,
  started_by       uuid        not null references auth.users(id) on delete cascade,
  duration_seconds int         not null check (duration_seconds in (1500, 3000)),
  started_at       timestamptz not null default now(),
  ends_at          timestamptz not null,
  finished_at      timestamptz
);

-- ── شات الغرفة ──────────────────────────────────────────────────────
create table if not exists public.study_room_messages (
  id        uuid        primary key default gen_random_uuid(),
  room_id   uuid        not null references public.study_rooms(id) on delete cascade,
  author_id uuid        not null references auth.users(id) on delete cascade,
  body      text        not null check (char_length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);

-- ── RLS ─────────────────────────────────────────────────────────────
alter table public.study_rooms         enable row level security;
alter table public.study_room_members  enable row level security;
alter table public.study_room_sessions enable row level security;
alter table public.study_room_messages enable row level security;

-- الغرف: القراءة للمسجلين، الإنشاء لصاحبها، الإغلاق لصاحبها
drop policy if exists "rooms_select_authed" on public.study_rooms;
create policy "rooms_select_authed" on public.study_rooms
  for select to authenticated using (true);
drop policy if exists "rooms_insert_host" on public.study_rooms;
create policy "rooms_insert_host" on public.study_rooms
  for insert to authenticated with check (host_id = auth.uid());
drop policy if exists "rooms_update_host" on public.study_rooms;
create policy "rooms_update_host" on public.study_rooms
  for update to authenticated using (host_id = auth.uid());

-- الأعضاء: قراءة للجميع، الانضمام/الخروج بنفسه فقط
drop policy if exists "members_select_authed" on public.study_room_members;
create policy "members_select_authed" on public.study_room_members
  for select to authenticated using (true);
drop policy if exists "members_insert_self" on public.study_room_members;
create policy "members_insert_self" on public.study_room_members
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "members_delete_self" on public.study_room_members;
create policy "members_delete_self" on public.study_room_members
  for delete to authenticated using (user_id = auth.uid());
drop policy if exists "members_update_self" on public.study_room_members;
create policy "members_update_self" on public.study_room_members
  for update to authenticated using (user_id = auth.uid());

-- الجلسات: قراءة للجميع، الكتابة عبر الـRPCs فقط
drop policy if exists "sessions_select_authed" on public.study_room_sessions;
create policy "sessions_select_authed" on public.study_room_sessions
  for select to authenticated using (true);

-- الشات: قراءة للمسجلين، كتابة لأعضاء الغرفة فقط
drop policy if exists "messages_select_authed" on public.study_room_messages;
create policy "messages_select_authed" on public.study_room_messages
  for select to authenticated using (true);
drop policy if exists "messages_insert_member" on public.study_room_messages;
create policy "messages_insert_member" on public.study_room_messages
  for insert to authenticated with check (
    author_id = auth.uid()
    and exists (
      select 1 from public.study_rooms r
      join public.study_room_members m on m.room_id = r.id and m.user_id = auth.uid()
      where r.id = room_id and r.status = 'open'
    )
  );

-- ── فهارس ───────────────────────────────────────────────────────────
create index if not exists study_rooms_status_idx   on public.study_rooms(status, created_at desc);
create index if not exists members_seen_idx         on public.study_room_members(room_id, last_seen_at desc);
create index if not exists sessions_room_idx        on public.study_room_sessions(room_id, started_at desc);
create index if not exists messages_room_idx        on public.study_room_messages(room_id, created_at);

-- ── RPCs ────────────────────────────────────────────────────────────

-- الانضمام: الغرفة مفتوحة ولسه فيها مكان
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

-- الخروج
create or replace function public.leave_study_room(p_room_id uuid)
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
  delete from public.study_room_members where room_id = p_room_id and user_id = v_me;
  return jsonb_build_object('ok', true);
end;
$$;

-- بدء جلسة تركيز: المضيف فقط، ومفيش جلسة شغالة
create or replace function public.start_room_session(p_room_id uuid, p_duration_seconds int)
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
  if p_duration_seconds not in (1500, 3000) then
    return jsonb_build_object('ok', false, 'code', 'invalid_duration');
  end if;
  select * into v_room from public.study_rooms where id = p_room_id and status = 'open';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_room.host_id <> v_me then
    return jsonb_build_object('ok', false, 'code', 'host_only');
  end if;
  if exists (
    select 1 from public.study_room_sessions
    where room_id = p_room_id and finished_at is null and ends_at > now()
  ) then
    return jsonb_build_object('ok', false, 'code', 'session_active');
  end if;
  insert into public.study_room_sessions (room_id, started_by, duration_seconds, ends_at)
  values (p_room_id, v_me, p_duration_seconds, now() + make_interval(secs => p_duration_seconds));
  return jsonb_build_object('ok', true);
end;
$$;

-- إيقاف الجلسة: المضيف فقط
create or replace function public.stop_room_session(p_room_id uuid)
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
  select * into v_room from public.study_rooms where id = p_room_id and status = 'open';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_room.host_id <> v_me then
    return jsonb_build_object('ok', false, 'code', 'host_only');
  end if;
  update public.study_room_sessions set finished_at = now()
  where room_id = p_room_id and finished_at is null and ends_at > now();
  return jsonb_build_object('ok', true);
end;
$$;

-- النبض: تسجيل الحضور + احتساب ثواني التركيز أثناء جلسة شغالة (لأعضاء الغرفة)
create or replace function public.study_room_heartbeat(p_room_id uuid, p_seconds int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me       uuid := auth.uid();
  v_active   public.study_room_sessions;
  v_added    int := 0;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  if not exists (select 1 from public.study_room_members where room_id = p_room_id and user_id = v_me) then
    return jsonb_build_object('ok', false, 'code', 'not_member');
  end if;

  update public.study_room_members set last_seen_at = now()
  where room_id = p_room_id and user_id = v_me;

  -- جلسة انتهت طبيعيًا؟ أي عضو ي_finalize_ها ويحسب المكتملين
  perform public.finalize_room_sessions(p_room_id);

  select * into v_active from public.study_room_sessions
  where room_id = p_room_id and finished_at is null and ends_at > now()
  order by started_at desc limit 1;

  if found then
    v_added := greatest(0, least(coalesce(p_seconds, 0), 90));
    update public.study_room_members
    set focus_seconds = focus_seconds + v_added
    where room_id = p_room_id and user_id = v_me;
  end if;

  return jsonb_build_object('ok', true, 'focus_added', v_added);
end;
$$;

-- إغلاق الجلسات المنتهية + عدّ من كمّل الجلسة (80%+ من المدة)
create or replace function public.finalize_room_sessions(p_room_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  with done as (
    update public.study_room_sessions
    set finished_at = ends_at
    where room_id = p_room_id and finished_at is null and ends_at <= now()
    returning id, duration_seconds
  )
  update public.study_room_members m
  set completed_sessions = completed_sessions + 1
  from done
  where m.room_id = p_room_id
    and m.focus_seconds >= (done.duration_seconds * 0.8) - 120;
end;
$$;

revoke all on function public.join_study_room(uuid) from public;
grant execute on function public.join_study_room(uuid) to authenticated;
revoke all on function public.leave_study_room(uuid) from public;
grant execute on function public.leave_study_room(uuid) to authenticated;
revoke all on function public.start_room_session(uuid, int) from public;
grant execute on function public.start_room_session(uuid, int) to authenticated;
revoke all on function public.stop_room_session(uuid) from public;
grant execute on function public.stop_room_session(uuid) to authenticated;
revoke all on function public.study_room_heartbeat(uuid, int) from public;
grant execute on function public.study_room_heartbeat(uuid, int) to authenticated;
revoke all on function public.finalize_room_sessions(uuid) from public;
grant execute on function public.finalize_room_sessions(uuid) to authenticated;
