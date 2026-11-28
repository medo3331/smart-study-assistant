-- ============================================================
-- db/129 — Magic Chess Universe: Clubs + Seasons (Phase 6 — Master Spec)
-- نُوادي شطرنج جامعية + موسم شهري بجوائز Coins للـ Top 3.
--
-- Clubs: أي طالب يعمل نادي (اسم + إيموجي + جامعة اختيارية)، والنادي
--   له ترتيب داخلي بمتوسط/أعلى Rating لأعضائه. القراءة عامة — الكتابة RPCs فقط.
-- Seasons: موسم = شهر ميلادي × فئة وقت. نقاط Arena (فوز 3 · تعادل 1).
--   الإغلاق lazy: أول قراءة بعد بداية شهر جديد بتقفل موسم الشهر اللي فات
--   وتمنح Top 3 جوائز عبر add_coins_grant (db/118 — class 'rewards').
-- ============================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) النوادي
-- ----------------------------------------------------------------------------
create table if not exists public.chess_clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 3 and 40),
  emoji text not null default '♟️',
  university text,
  college text,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.chess_clubs enable row level security;
drop policy if exists "chess_clubs_read" on public.chess_clubs;
create policy "chess_clubs_read" on public.chess_clubs
  for select using (true); -- النوادي عامة — الكتابة RPCs فقط (لا policies كتابة)

-- ----------------------------------------------------------------------------
-- ٢) الأعضاء
-- ----------------------------------------------------------------------------
create table if not exists public.chess_club_members (
  club_id uuid not null references public.chess_clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

alter table public.chess_club_members enable row level security;
drop policy if exists "chess_club_members_read" on public.chess_club_members;
create policy "chess_club_members_read" on public.chess_club_members
  for select using (true); -- قوايم الأعضاء عامة — الكتابة RPCs فقط

create index if not exists chess_club_members_user_idx
  on public.chess_club_members (user_id);

-- ----------------------------------------------------------------------------
-- ٣) إنشاء نادي — المنشئ يبقى المالك وأول عضو (حد أقصى 5 نوادي للطالب)
-- ----------------------------------------------------------------------------
create or replace function public.chess_club_create(p_name text, p_emoji text, p_university text, p_college text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  v_member_count int;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_name is null or length(trim(p_name)) < 3 or length(trim(p_name)) > 40 then
    raise exception 'BAD_NAME';
  end if;
  if p_university is not null and length(trim(p_university)) > 60 then raise exception 'BAD_UNIVERSITY'; end if;
  if p_college is not null and length(trim(p_college)) > 60 then raise exception 'BAD_COLLEGE'; end if;

  -- لا سبام: أقصى 5 عضويات لكل طالب
  select count(*) into v_member_count from public.chess_club_members where user_id = uid;
  if v_member_count >= 5 then raise exception 'TOO_MANY_CLUBS'; end if;

  insert into public.chess_clubs (name, emoji, university, college, owner_id)
  values (trim(p_name),
          coalesce(nullif(trim(p_emoji), ''), '♟️'),
          nullif(trim(coalesce(p_university, '')), ''),
          nullif(trim(coalesce(p_college, '')), ''),
          uid)
  returning id into cid;

  insert into public.chess_club_members (club_id, user_id, role)
  values (cid, uid, 'owner') on conflict do nothing;

  return cid;
end;
$$;

revoke all on function public.chess_club_create(text, text, text, text) from public, anon;
grant execute on function public.chess_club_create(text, text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- ٤) انضمام / خروج / حذف
-- ----------------------------------------------------------------------------
create or replace function public.chess_club_join(p_club_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_count int;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select count(*) into v_count from public.chess_club_members where club_id = p_club_id;
  if v_count >= 200 then raise exception 'CLUB_FULL'; end if;
  insert into public.chess_club_members (club_id, user_id, role)
  values (p_club_id, uid, 'member') on conflict do nothing;
end;
$$;

create or replace function public.chess_club_leave(p_club_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if exists (select 1 from public.chess_club_members where club_id = p_club_id and user_id = uid and role = 'owner') then
    raise exception 'OWNER_CANT_LEAVE'; -- المالك يحذف النادي بدل ما يخرج
  end if;
  delete from public.chess_club_members where club_id = p_club_id and user_id = uid;
end;
$$;

create or replace function public.chess_club_delete(p_club_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  delete from public.chess_clubs where id = p_club_id and owner_id = uid;
  if not found then raise exception 'NOT_OWNER'; end if;
end;
$$;

revoke all on function public.chess_club_join(uuid) from public, anon;
revoke all on function public.chess_club_leave(uuid) from public, anon;
revoke all on function public.chess_club_delete(uuid) from public, anon;
grant execute on function public.chess_club_join(uuid) to authenticated;
grant execute on function public.chess_club_leave(uuid) to authenticated;
grant execute on function public.chess_club_delete(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- ٥) قوايم القراءة — النوادي (بمتوسط Rating) + أعضاء نادي + نواديّ
-- ----------------------------------------------------------------------------
create or replace function public.chess_club_list()
returns table (
  id uuid,
  name text,
  emoji text,
  university text,
  college text,
  owner_id uuid,
  member_count bigint,
  avg_rating int,
  created_at timestamptz
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select c.id, c.name, c.emoji, c.university, c.college, c.owner_id,
         count(m.user_id) as member_count,
         coalesce(round(avg(coalesce(r.blitz, 1200))), 1200)::int as avg_rating,
         c.created_at
    from public.chess_clubs c
    left join public.chess_club_members m on m.club_id = c.id
    left join public.chess_ratings r on r.user_id = m.user_id
   group by c.id
   order by member_count desc, avg_rating desc, c.created_at asc
   limit 50
$$;

create or replace function public.chess_club_members(p_club_id uuid)
returns table (
  user_id uuid,
  display_name text,
  handle text,
  role text,
  rating int,
  wins int,
  joined_at timestamptz
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select m.user_id, coalesce(sp.display_name, pr.display_name), sp.handle, m.role,
         coalesce(r.blitz, 1200)::int, coalesce(r.wins, 0), m.joined_at
    from public.chess_club_members m
    join public.profiles pr on pr.id = m.user_id
    left join public.social_profiles sp on sp.user_id = m.user_id
    left join public.chess_ratings r on r.user_id = m.user_id
   where m.club_id = p_club_id
   order by coalesce(r.blitz, 1200) desc, m.joined_at asc
   limit 100
$$;

create or replace function public.chess_club_mine()
returns table (
  id uuid,
  name text,
  emoji text,
  university text,
  college text,
  role text,
  member_count bigint
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select c.id, c.name, c.emoji, c.university, c.college, m.role,
         (select count(*) from public.chess_club_members x where x.club_id = c.id) as member_count
    from public.chess_clubs c
    join public.chess_club_members m on m.club_id = c.id and m.user_id = auth.uid()
   order by c.created_at asc
$$;

revoke all on function public.chess_club_list() from public, anon;
revoke all on function public.chess_club_members(uuid) from public, anon;
revoke all on function public.chess_club_mine() from public, anon;
grant execute on function public.chess_club_list() to authenticated;
grant execute on function public.chess_club_members(uuid) to authenticated;
grant execute on function public.chess_club_mine() to authenticated;

-- ----------------------------------------------------------------------------
-- ٦) المواسم — موسم = شهر × فئة · نقاط Arena (3/1/0) + جوائز Top 3
-- ----------------------------------------------------------------------------
create table if not exists public.chess_seasons (
  id uuid primary key default gen_random_uuid(),
  year int not null,
  month int not null check (month between 1 and 12),
  category text not null check (category in ('bullet','blitz','rapid','classical')),
  status text not null default 'active' check (status in ('active','finished')),
  paid_at timestamptz,
  unique (year, month, category)
);

alter table public.chess_seasons enable row level security;
drop policy if exists "chess_seasons_read" on public.chess_seasons;
create policy "chess_seasons_read" on public.chess_seasons
  for select using (true); -- قراءة عامة — الكتابة من RPCs الداخلية بس

-- سجل الجوائز الممنوحة (للعرض بعد الإغلاق)
create table if not exists public.chess_season_rewards (
  season_year int not null,
  season_month int not null,
  category text not null,
  rank int not null check (rank between 1 and 3),
  user_id uuid not null references auth.users(id) on delete cascade,
  coins int not null,
  paid_at timestamptz not null default now(),
  primary key (season_year, season_month, category, rank)
);

alter table public.chess_season_rewards enable row level security;
drop policy if exists "chess_season_rewards_read" on public.chess_season_rewards;
create policy "chess_season_rewards_read" on public.chess_season_rewards
  for select using (true); -- سجل الجوائز عام — الكتابة داخل الدوال بس

create index if not exists chess_season_rewards_recent_idx
  on public.chess_season_rewards (season_year desc, season_month desc, category);

-- إغلاق lazy — بتتنادى من دوال القراءة: تقفل أي موسم active شهره عدّى
-- وبتمنح Top 3 جوائز (200/150/100) عبر add_coins_grant (class rewards)
create or replace function public.chess_season_sync()
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  cur_y int := extract(year from now())::int;
  cur_m int := extract(month from now())::int;
  cat text;
  s record;
  month_start timestamptz;
  next_start timestamptz;
  v_uid uuid;
  v_pts bigint;
  v_rank int;
  v_coins int;
begin
  -- سيّد موسم الشهر الحالي لكل الفئات
  foreach cat in array array['bullet','blitz','rapid','classical'] loop
    insert into public.chess_seasons (year, month, category) values (cur_y, cur_m, cat)
    on conflict (year, month, category) do nothing;
  end loop;

  -- أقفل المواسم اللي عدّى وقتها
  for s in select * from public.chess_seasons
           where status = 'active' and (year < cur_y or (year = cur_y and month < cur_m))
  loop
    month_start := make_timestamptz(s.year, s.month, 1, 0, 0, 0);
    next_start := month_start + interval '1 month';

    for v_rank in 1..3 loop
      select v.user_id, v.pts into v_uid, v_pts
        from public.chess_games g
        cross join lateral (values (g.white, 'w'), (g.black, 'b')) as v(user_id, side)
       where g.status = 'finished' and g.rated and g.category = s.category
         and g.ended_at >= month_start and g.ended_at < next_start
       group by v.user_id
       order by sum(case when g.result = 'draw' then 1
                         when (g.result = 'white' and v.side = 'w')
                           or (g.result = 'black' and v.side = 'b') then 3 else 0 end) desc,
                count(*) desc
       offset (v_rank - 1) limit 1;

      if v_uid is null then exit; end if; -- مفيش لاعبين كفاية

      v_coins := case v_rank when 1 then 200 when 2 then 150 else 100 end;

      insert into public.chess_season_rewards (season_year, season_month, category, rank, user_id, coins)
      values (s.year, s.month, s.category, v_rank, v_uid, v_coins)
      on conflict do nothing;

      perform public.add_coins_grant(
        v_uid, 'chess_season', 'rewards',
        s.year || '-' || lpad(s.month::text, 2, '0') || '-' || s.category,
        v_coins,
        jsonb_build_object('season', s.year || '-' || lpad(s.month::text, 2, '0'), 'category', s.category, 'rank', v_rank)
      );
    end loop;

    update public.chess_seasons set status = 'finished', paid_at = now() where id = s.id;
  end loop;
end;
$$;

revoke all on function public.chess_season_sync() from public, anon;

-- ترتيب الموسم الحالي (live) — Top 10 لكل فئة
create or replace function public.chess_season_current(p_category text)
returns table (
  rank bigint,
  user_id uuid,
  display_name text,
  handle text,
  code text,
  points bigint,
  wins bigint,
  games bigint
)
language plpgsql
security definer
set search_path = public, pg_catalog
stable
as $$
declare
  cur_y int := extract(year from now())::int;
  cur_m int := extract(month from now())::int;
begin
  if p_category not in ('bullet','blitz','rapid','classical') then raise exception 'BAD_CATEGORY'; end if;
  perform public.chess_season_sync();

  return query
  with played as (
    select v.user_id,
           sum(case when g.result = 'draw' then 1
                    when (g.result = 'white' and v.side = 'w')
                      or (g.result = 'black' and v.side = 'b') then 3
                    else 0 end) as pts,
           sum(case when (g.result = 'white' and v.side = 'w')
                      or (g.result = 'black' and v.side = 'b') then 1 else 0 end) as wn,
           count(*) as games
      from public.chess_games g
      cross join lateral (values (g.white, 'w'), (g.black, 'b')) as v(user_id, side)
     where g.status = 'finished' and g.rated and g.category = p_category
       and g.ended_at >= make_timestamptz(cur_y, cur_m, 1, 0, 0, 0)
       and g.ended_at < make_timestamptz(cur_y, cur_m, 1, 0, 0, 0) + interval '1 month'
     group by v.user_id
  )
  select row_number() over (order by played.pts desc, played.games desc),
         played.user_id, coalesce(sp.display_name, pr.display_name), sp.handle, pr.public_user_code,
         played.pts, played.wn, played.games
    from played
    join public.profiles pr on pr.id = played.user_id
    left join public.social_profiles sp on sp.user_id = played.user_id
   order by played.pts desc, played.games desc
   limit 10;
end;
$$;

revoke all on function public.chess_season_current(text) from public, anon;
grant execute on function public.chess_season_current(text) to authenticated;

-- جوائز آخر موسم مقفول (للعرض) — أول ما يتقفل الجوائز بتبقى منحونة فعلًا
create or replace function public.chess_season_last_winners()
returns table (
  season_year int,
  season_month int,
  category text,
  rank int,
  display_name text,
  handle text,
  code text,
  coins int
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select w.season_year, w.season_month, w.category, w.rank, coalesce(sp.display_name, pr.display_name), sp.handle, pr.public_user_code, w.coins
    from public.chess_season_rewards w
    join public.profiles pr on pr.id = w.user_id
    left join public.social_profiles sp on sp.user_id = w.user_id
   where (w.season_year, w.season_month) = (
     select season_year, season_month from public.chess_season_rewards
      order by season_year desc, season_month desc limit 1
   )
   order by w.category asc, w.rank asc
$$;

revoke all on function public.chess_season_last_winners() from public, anon;
grant execute on function public.chess_season_last_winners() to authenticated;

COMMIT;
