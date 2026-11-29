-- ============================================================
-- db/127 — Magic Chess Competitive (Phase 4 — Master Spec)
-- بطولات Arena + متصدرون أسبوعي.
--
-- نمط البطولة: **Arena** — أي مباراة مرتبة في فئة البطولة أثناء مديتها
-- بتحسب نقاط تلقائيًا للاعبين المشتركين: فوز 3 · تعادل 1 · خسارة 0.
-- النهاية lazy: أول قراءة بعد انتهاء المدة بتقفل البطولة.
-- ============================================================

-- ١) البطولات
create table if not exists public.chess_tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null check (category in ('bullet','blitz','rapid','classical')),
  status text not null default 'active' check (status in ('active','finished')),
  created_by uuid not null references auth.users(id) on delete cascade,
  ends_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.chess_tournaments enable row level security;
drop policy if exists "chess_tournaments_read" on public.chess_tournaments;
create policy "chess_tournaments_read" on public.chess_tournaments
  for select using (true); -- البطولات عامة

-- ٢) المشتركون والنقاط — الكتابة من السيرفر بس
create table if not exists public.chess_tournament_players (
  tournament_id uuid not null references public.chess_tournaments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  points int not null default 0,
  wins int not null default 0,
  draws int not null default 0,
  losses int not null default 0,
  joined_at timestamptz not null default now(),
  primary key (tournament_id, user_id)
);

alter table public.chess_tournament_players enable row level security;
drop policy if exists "chess_tournament_players_read" on public.chess_tournament_players;
create policy "chess_tournament_players_read" on public.chess_tournament_players
  for select using (true); -- الترتيب عام

create index if not exists chess_tournament_players_rank_idx
  on public.chess_tournament_players (tournament_id, points desc, wins desc);

-- ٣) إنشاء بطولة — تبدأ فورًا وتقفل لوحدها بعد المدة
create or replace function public.chess_tournament_create(p_name text, p_category text, p_duration_hours int)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tid uuid;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_name is null or length(trim(p_name)) < 3 or length(trim(p_name)) > 60 then
    raise exception 'BAD_NAME';
  end if;
  if p_category not in ('bullet','blitz','rapid','classical') then raise exception 'BAD_CATEGORY'; end if;
  if p_duration_hours is null or p_duration_hours < 1 or p_duration_hours > 72 then
    raise exception 'BAD_DURATION';
  end if;

  insert into public.chess_tournaments (name, category, created_by, ends_at)
  values (trim(p_name), p_category, uid, now() + (p_duration_hours || ' hours')::interval)
  returning id into tid;

  -- المنشئ مشترك تلقائيًا
  insert into public.chess_tournament_players (tournament_id, user_id)
  values (tid, uid) on conflict do nothing;

  return tid;
end;
$$;

grant execute on function public.chess_tournament_create(text, text, int) to authenticated;

-- ٤) الانضمام — للبطولات الشغالة بس
create or replace function public.chess_tournament_join(p_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  t record;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into t from public.chess_tournaments where id = p_tournament_id;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;
  if t.status <> 'active' or t.ends_at < now() then raise exception 'TOURNAMENT_CLOSED'; end if;

  insert into public.chess_tournament_players (tournament_id, user_id)
  values (p_tournament_id, uid) on conflict do nothing;
end;
$$;

grant execute on function public.chess_tournament_join(uuid) to authenticated;

-- ٥) قايمة البطولات — قفل lazy للمنتهية + عدد المشتركين
create or replace function public.chess_tournament_list()
returns table (
  id uuid,
  name text,
  category text,
  status text,
  ends_at timestamptz,
  players bigint,
  created_by_name text
)
language sql
security definer
set search_path = public, pg_catalog
as $$
  update public.chess_tournaments
    set status = 'finished'
    where status = 'active' and ends_at < now();

  select t.id, t.name, t.category, t.status, t.ends_at,
         (select count(*) from public.chess_tournament_players tp where tp.tournament_id = t.id),
         coalesce(sp.display_name, pr.display_name)
    from public.chess_tournaments t
    join public.profiles pr on pr.id = t.created_by
    left join public.social_profiles sp on sp.user_id = t.created_by
   order by (t.status = 'active') desc, t.ends_at asc
   limit 20;
$$;

revoke all on function public.chess_tournament_list() from public, anon;
grant execute on function public.chess_tournament_list() to authenticated;

-- ٦) ترتيب بطولة — بيقفلها لو عدت مدتها
create or replace function public.chess_tournament_standings(p_tournament_id uuid)
returns table (
  rank         bigint,
  user_id      uuid,
  display_name text,
  handle       text,
  code         text,
  points       int,
  wins         int,
  draws        int,
  losses       int
)
language sql
security definer
set search_path = public, pg_catalog
as $$
  update public.chess_tournaments
    set status = 'finished'
    where id = p_tournament_id and status = 'active' and ends_at < now();

  select row_number() over (order by tp.points desc, tp.wins desc, tp.draws desc) as rank,
         tp.user_id,
         coalesce(sp.display_name, pr.display_name),
         sp.handle,
         pr.public_user_code,
         tp.points, tp.wins, tp.draws, tp.losses
    from public.chess_tournament_players tp
    join public.profiles pr on pr.id = tp.user_id
    left join public.social_profiles sp on sp.user_id = tp.user_id
   where tp.tournament_id = p_tournament_id
   order by tp.points desc, tp.wins desc, tp.draws desc
   limit 50;
$$;

revoke all on function public.chess_tournament_standings(uuid) from public, anon;
grant execute on function public.chess_tournament_standings(uuid) to authenticated;

-- ٧) نقاط البطولات — إعادة تعريف chess_finish_game مع منح النقاط
--    (نفس منطق db/125 + block البطولات: فوز 3 · تعادل 1 · خسارة 0)
create or replace function public.chess_finish_game(p_game_id uuid, p_result text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  wr int; br int;
  sw numeric; sb numeric;
begin
  if p_result not in ('white','black','draw') then
    raise exception 'BAD_RESULT';
  end if;

  select * into g from public.chess_games where id = p_game_id;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;
  if g.status <> 'active' then return; end if; -- idempotent

  update public.chess_games
    set status = 'finished',
        result = p_result,
        result_reason = p_reason,
        ended_at = now(),
        updated_at = now()
    where id = p_game_id;

  if not g.rated then return; end if;

  insert into public.chess_ratings (user_id) values (g.white), (g.black)
    on conflict (user_id) do nothing;

  select
    case p_result when 'white' then 1 when 'draw' then 0.5 else 0 end,
    case p_result when 'black' then 1 when 'draw' then 0.5 else 0 end
  into sw, sb;

  select
    case g.category when 'bullet' then r.bullet when 'blitz' then r.blitz
                     when 'rapid' then r.rapid else r.classical end,
    case g.category when 'bullet' then b.bullet when 'blitz' then b.blitz
                     when 'rapid' then b.rapid else b.classical end
  into wr, br
  from public.chess_ratings r, public.chess_ratings b
  where r.user_id = g.white and b.user_id = g.black;

  update public.chess_ratings set
    wins = wins + (case when p_result = 'white' then 1 else 0 end),
    losses = losses + (case when p_result = 'black' then 1 else 0 end),
    draws = draws + (case when p_result = 'draw' then 1 else 0 end),
    bullet = case when g.category = 'bullet' then public.chess_elo(bullet, br, sw, 32) else bullet end,
    blitz = case when g.category = 'blitz' then public.chess_elo(blitz, br, sw, 32) else blitz end,
    rapid = case when g.category = 'rapid' then public.chess_elo(rapid, br, sw, 32) else rapid end,
    classical = case when g.category = 'classical' then public.chess_elo(classical, br, sw, 32) else classical end,
    updated_at = now()
  where user_id = g.white;

  update public.chess_ratings set
    wins = wins + (case when p_result = 'black' then 1 else 0 end),
    losses = losses + (case when p_result = 'white' then 1 else 0 end),
    draws = draws + (case when p_result = 'draw' then 1 else 0 end),
    bullet = case when g.category = 'bullet' then public.chess_elo(bullet, wr, sb, 32) else bullet end,
    blitz = case when g.category = 'blitz' then public.chess_elo(blitz, wr, sb, 32) else blitz end,
    rapid = case when g.category = 'rapid' then public.chess_elo(rapid, wr, sb, 32) else rapid end,
    classical = case when g.category = 'classical' then public.chess_elo(classical, wr, sb, 32) else classical end,
    updated_at = now()
  where user_id = g.black;

  -- نقاط البطولات: بطولة نشطة في نفس الفئة يشترك فيها اللاعبان
  update public.chess_tournament_players tp
    set points = points + case when p_result = 'draw' then 1
                               when tp.user_id = case when p_result = 'white' then g.white else g.black end then 3
                               else 0 end,
        wins = wins + case when tp.user_id = case when p_result = 'white' then g.white else g.black end then 1 else 0 end,
        draws = draws + case when p_result = 'draw' then 1 else 0 end,
        losses = losses + case when tp.user_id = case when p_result = 'white' then g.black else g.white end then 1 else 0 end
    where tp.user_id in (g.white, g.black)
      and exists (
        select 1 from public.chess_tournaments t
        where t.id = tp.tournament_id
          and t.status = 'active'
          and t.ends_at > now()
          and t.category = g.category
      );
end;
$$;

revoke execute on function public.chess_finish_game(uuid, text, text) from public, anon, authenticated;
grant execute on function public.chess_finish_game(uuid, text, text) to service_role;

-- ٨) متصدرون أسبوعي — نقاط آخر ٧ أيام لكل فئة
create or replace function public.chess_top_weekly(p_category text)
returns table (
  rank         bigint,
  user_id      uuid,
  display_name text,
  handle       text,
  code         text,
  points       bigint,
  wins         bigint,
  games        bigint
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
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
       and g.ended_at > now() - interval '7 days'
     group by v.user_id
  )
  select row_number() over (order by played.pts desc, played.wn desc),
         played.user_id,
         coalesce(sp.display_name, pr.display_name),
         sp.handle,
         pr.public_user_code,
         played.pts, played.wn, played.games
    from played
    join public.profiles pr on pr.id = played.user_id
    left join public.social_profiles sp on sp.user_id = played.user_id
   order by played.pts desc, played.wn desc
   limit 20
$$;

revoke all on function public.chess_top_weekly(text) from public, anon;
grant execute on function public.chess_top_weekly(text) to authenticated;

-- ٩) فهرس لاستعلامات الأسبوع
create index if not exists chess_games_weekly_idx
  on public.chess_games (category, status, ended_at);
