-- ============================================================
-- db/126 — Magic Chess Social (Phase 3 — Master Spec)
-- غرف خاصة + تحدي الأصدقاء (كود/لينك) + Rematch + مشاهدة مباشرة + متصدرين.
--
-- المعمارية:
--   - chess_rooms: غرفة بكود قصير — المضيف يعملها، والصاحب ينضم بالكود/اللينك،
--     وعند الانضمام بتتعمل مباراة فورًا (نفس إعدادات الغرفة).
--   - chess_games.spectate: مباراة قابلة للمشاهدة (تفعيل/إيقاف) — سياسة قراءة.
--   - chess_top_players: متصدرون لكل فئة وقت (Rating).
--   - chess_live_games: مباريات شغالة قابلة للمشاهدة دلوقتي.
-- ============================================================

-- 1) المباريات: عمود المشاهدة + سياسة قراءة أوسع
alter table public.chess_games add column if not exists spectate boolean not null default true;

drop policy if exists "chess_games_players_read" on public.chess_games;
drop policy if exists "chess_games_spectate_read" on public.chess_games;
create policy "chess_games_spectate_read" on public.chess_games
  for select using (spectate = true or auth.uid() = white or auth.uid() = black);

-- 2) الغرف — الكود هو طريقة الدعوة
create table if not exists public.chess_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host uuid not null references auth.users(id) on delete cascade,
  guest uuid references auth.users(id) on delete cascade,
  category text not null check (category in ('bullet','blitz','rapid','classical')),
  initial_seconds int not null check (initial_seconds between 30 and 5400),
  increment_seconds int not null default 0 check (increment_seconds between 0 and 60),
  rated boolean not null default false,
  status text not null default 'open' check (status in ('open','declined','cancelled','consumed')),
  game_id uuid references public.chess_games(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.chess_rooms enable row level security;
drop policy if exists "chess_rooms_members_read" on public.chess_rooms;
create policy "chess_rooms_members_read" on public.chess_rooms
  for select using (auth.uid() = host or auth.uid() = guest);

-- 3) إنشاء غرفة — اختياري: خصم محدد (للـ Rematch)
create or replace function public.chess_room_create(
  p_category text, p_initial_seconds int, p_increment_seconds int, p_rated boolean, p_opponent uuid default null
)
returns table (room_id uuid, code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  new_code text;
  rid uuid;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_category not in ('bullet','blitz','rapid','classical') then raise exception 'BAD_CATEGORY'; end if;
  if p_initial_seconds is null or p_initial_seconds < 30 or p_initial_seconds > 5400
     or p_increment_seconds is null or p_increment_seconds < 0 or p_increment_seconds > 60 then
    raise exception 'BAD_TIME';
  end if;
  if p_opponent is not null and p_opponent = uid then raise exception 'BAD_OPPONENT'; end if;

  -- كود قصير فريد (٦ حروف)
  loop
    new_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.chess_rooms where code = new_code);
  end loop;

  insert into public.chess_rooms (code, host, guest, category, initial_seconds, increment_seconds, rated)
  values (new_code, uid, p_opponent, p_category, p_initial_seconds, p_increment_seconds, p_rated)
  returning id into rid;

  return query select rid, new_code;
end;
$$;

grant execute on function public.chess_room_create(text, int, int, boolean, uuid) to authenticated;

-- 4) الدخول/المتابعة — الصاحب يستنى، والضيف بينضم وبتتعمل المباراة فورًا
create or replace function public.chess_room_poll(p_room_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r record;
  gid uuid;
  i_am_white boolean;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into r from public.chess_rooms where id = p_room_id for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  if r.status = 'consumed' then
    -- المباراة اتعلبت خلاص — لاعب المباراة بس اللي بيشوفها
    if uid = r.host or uid = r.guest then return r.game_id; end if;
    raise exception 'NOT_MEMBER';
  end if;

  if r.status in ('declined', 'cancelled') then
    raise exception 'ROOM_CLOSED';
  end if;

  -- المضيف بيسأل بس — مستني ضيف
  if uid = r.host then
    return null;
  end if;

  -- ضيف جديد — يحجز مكانه وبتتعمل المباراة
  if r.guest is null then
    i_am_white := random() < 0.5;
    insert into public.chess_games
      (white, black, category, initial_seconds, increment_seconds, rated, state, white_ms, black_ms)
    values
      (case when i_am_white then uid else r.host end,
       case when i_am_white then r.host else uid end,
       r.category, r.initial_seconds, r.increment_seconds, r.rated,
       public.chess_initial_state(), r.initial_seconds * 1000, r.initial_seconds * 1000)
    returning id into gid;

    update public.chess_rooms
      set guest = uid, status = 'consumed', game_id = gid, updated_at = now()
      where id = p_room_id;

    return gid;
  end if;

  -- الغرفة مليانة بواحد تاني
  raise exception 'ROOM_FULL';
end;
$$;

grant execute on function public.chess_room_poll(uuid) to authenticated;

-- 5) رفض الدعوة (الضيف) / إلغاء الغرفة (المضيف)
create or replace function public.chess_room_decline(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
  update public.chess_rooms
    set status = 'declined', updated_at = now()
    where id = p_room_id and auth.uid() = host and status = 'open' and guest is not null;
end;
$$;

create or replace function public.chess_room_cancel(p_room_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.chess_rooms
    set status = 'cancelled', updated_at = now()
    where id = p_room_id and auth.uid() = host and status = 'open';
$$;

grant execute on function public.chess_room_decline(uuid) to authenticated;
grant execute on function public.chess_room_cancel(uuid) to authenticated;

-- 6) بحث بغرفة بالكود — للانضمام من لينك/كود
create or replace function public.chess_room_by_code(p_code text)
returns uuid
language sql
security definer
set search_path = public
stable
as $$
  select id from public.chess_rooms
  where code = upper(p_code) and status = 'open'
  limit 1;
$$;

grant execute on function public.chess_room_by_code(text) to authenticated;

-- 7) Rematch — أحد لاعبي مباراة خلصت يعمل تحدي جديد لنفس الخصم بنفس الإعدادات
create or replace function public.chess_rematch(p_game_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  g record;
  opp uuid;
  rid uuid;
  new_code text;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into g from public.chess_games where id = p_game_id;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if g.status <> 'finished' then raise exception 'GAME_NOT_FINISHED'; end if;
  if uid <> g.white and uid <> g.black then raise exception 'NOT_PLAYER'; end if;

  opp := case when uid = g.white then g.black else g.white end;

  loop
    new_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.chess_rooms where code = new_code);
  end loop;

  insert into public.chess_rooms (code, host, guest, category, initial_seconds, increment_seconds, rated)
  values (new_code, uid, opp, g.category, g.initial_seconds, g.increment_seconds, g.rated)
  returning id into rid;

  return rid;
end;
$$;

grant execute on function public.chess_rematch(uuid) to authenticated;

-- 8) المتصدرون — Top 20 لكل فئة وقت (نفس نمط arcade_leaderboard)
create or replace function public.chess_top_players(p_category text)
returns table (
  rank         bigint,
  user_id      uuid,
  display_name text,
  handle       text,
  code         text,
  rating       integer,
  wins         integer,
  losses       integer,
  draws        integer
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select row_number() over (order by rating_col desc, cr.wins desc) as rank,
         cr.user_id,
         coalesce(sp.display_name, pr.display_name) as display_name,
         sp.handle,
         pr.public_user_code,
         rating_col,
         cr.wins, cr.losses, cr.draws
    from public.chess_ratings cr
    join public.profiles pr on pr.id = cr.user_id
    left join public.social_profiles sp on sp.user_id = cr.user_id
    cross join lateral (
      select case p_category
        when 'bullet' then cr.bullet
        when 'blitz' then cr.blitz
        when 'rapid' then cr.rapid
        else cr.classical
      end as rating_col
    ) rc
   where p_category in ('bullet','blitz','rapid','classical')
   order by rating_col desc, cr.wins desc
   limit 20
$$;

revoke all on function public.chess_top_players(text) from public, anon;
grant execute on function public.chess_top_players(text) to authenticated;

-- 9) مباريات شغالة قابلة للمشاهدة دلوقتي
create or replace function public.chess_live_games()
returns table (
  game_id     uuid,
  category    text,
  initial_seconds int,
  increment_seconds int,
  rated       boolean,
  white_name  text,
  black_name  text,
  started_at  timestamptz
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select g.id, g.category, g.initial_seconds, g.increment_seconds, g.rated,
         coalesce(spw.display_name, prw.display_name) as white_name,
         coalesce(spb.display_name, prb.display_name) as black_name,
         g.created_at
    from public.chess_games g
    join public.profiles prw on prw.id = g.white
    join public.profiles prb on prb.id = g.black
    left join public.social_profiles spw on spw.user_id = g.white
    left join public.social_profiles spb on spb.user_id = g.black
   where g.status = 'active' and g.spectate = true
   order by g.created_at desc
   limit 12
$$;

revoke all on function public.chess_live_games() from public, anon;
grant execute on function public.chess_live_games() to authenticated;
