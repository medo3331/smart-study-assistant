-- ============================================================================
-- 142 — MAGIC LEAGUE 🏆 (Magic Football Universe — Phase 5)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- دوري أونلاين غير متزامن بين مديرين حقيقيين + فرق AI لتكميل العدد:
--   ١) football_leagues — دوريات الموسم الحالي (تُنشأ تلقائيًا عند أول انضمام).
--   ٢) football_league_members — جدول الترتيب لكل نادي (صف نادي AI بـ user_id
--      null + club_name + ai_rating — أندية AI مالهاش صف في football_clubs).
--   ٣) football_fixtures — جدول الذهاب (٩ جولات × ٥ مباريات لـ ١٠ فرق).
--      عمود user_id = منظور المدير اللي لعب المباراة (دليل مكافأة award_coins
--      في db/141: f.user_id = auth.uid() و f.result = 'win').
--   ٤) RPCs — كلها security definer:
--      - football_league_join:   انضمام + تعبئة النواقص بفرق AI + توليد الجدول
--                                (طريقة الدائرة — دوري من دور واحد، ٩ جولات).
--      - football_league_play:   لعب أقدم مباراة غير ملعوبة — نفس روح محاكاة
--                                football_match_play (db/140) + تحديث ترتيب
--                                الطرفين + حل مباريات AI×AI في نفس الجولة.
--      - football_league_standings: الترتيب مرتب بالنقاط ثم الفارق ثم له.
--
-- 💰 عقد الاقتصاد: المكافأة الوحيدة فوز الدوري عبر
--    select awarded from public.award_coins('football_league_win', fixture_id)
--    — ١٥ كوين، سقف ٢/يوم (قاعدة db/141 جاهزة). مفيش أي خصم/ربح مباشر جديد.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_leagues — الدوريات
-- ----------------------------------------------------------------------------

-- الموسم الحالي — سنة القاهرة (نفس منطق اليوم المحلي في db/121)
create or replace function public.football_league_current_season()
returns int
language sql
stable
set search_path = public, pg_catalog
as $$
  select extract(year from now() at time zone 'Africa/Cairo')::int;
$$;

create table if not exists public.football_leagues (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  season     int  not null,
  created_at timestamptz not null default now()
);

create index if not exists football_leagues_season_idx
  on public.football_leagues (season, created_at);

alter table public.football_leagues enable row level security;

-- ----------------------------------------------------------------------------
-- ٢) football_league_members — جدول الترتيب
--    النقاط عمود مولّد (فوز×٣ + تعادل×١) — مستحيل ينحرف عن النتائج.
--    أندية AI: user_id null + club_name ثابت + ai_rating (قوة الفريق الوهمي).
-- ----------------------------------------------------------------------------
create table if not exists public.football_league_members (
  league_id     uuid not null references public.football_leagues(id) on delete cascade,
  club_id       uuid not null,
  user_id       uuid references public.profiles(id) on delete cascade,
  club_name     text not null default '',          -- اسم عرض لأندية AI
  ai_rating     int,                               -- قوة نادي AI (٤٠..٩٠)
  played        int  not null default 0 check (played >= 0),
  won           int  not null default 0 check (won   >= 0),
  drawn         int  not null default 0 check (drawn >= 0),
  lost          int  not null default 0 check (lost  >= 0),
  goals_for     int  not null default 0 check (goals_for >= 0),
  goals_against int  not null default 0 check (goals_against >= 0),
  points        int generated always as (won * 3 + drawn) stored,
  joined_at     timestamptz not null default now(),
  -- unique(league_id, club_id) — نادي واحد في كل دوري
  primary key (league_id, club_id),
  constraint football_league_ai_rating_check check (
    user_id is not null or (ai_rating between 40 and 90 and char_length(btrim(club_name)) > 0)
  )
);

alter table public.football_league_members enable row level security;

drop policy if exists "football_league_members_owner_read" on public.football_league_members;
create policy "football_league_members_owner_read"
  on public.football_league_members
  for select
  using (auth.uid() = user_id);

-- policy الدوريات — بعد وجود جدول الأعضاء (بتبوّص عليه في الـ using)
drop policy if exists "football_leagues_member_read" on public.football_leagues;
create policy "football_leagues_member_read"
  on public.football_leagues
  for select
  using (exists (
    select 1 from public.football_league_members m
     where m.league_id = football_leagues.id
       and m.user_id = auth.uid()
  ));

-- ----------------------------------------------------------------------------
-- ٣) football_fixtures — جدول الذهاب (مواجهة واحدة لكل زوج)
--    user_id/result: منظور المدير اللي لعب المباراة فعليًا — هو دليل مكافأة
--    football_league_win في db/141، وبالأصل دي معركة بين طرفين (التزامن غير
--    متزامن: اللي يدخل يلعب أول مباراة مستنية له والطرف التاني بياخد النتيجة).
-- ----------------------------------------------------------------------------
create table if not exists public.football_fixtures (
  id            uuid primary key default gen_random_uuid(),
  league_id     uuid not null references public.football_leagues(id) on delete cascade,
  season        int  not null,
  matchday      int  not null check (matchday between 1 and 9),
  home_club_id  uuid not null,
  away_club_id  uuid not null,
  home_user_id  uuid,
  away_user_id  uuid,
  home_goals    int,
  away_goals    int,
  played        boolean not null default false,
  user_id       uuid,                              -- مين لعبها (دليل award_coins)
  result        text check (result in ('win','draw','loss')),  -- من منظور اللاعب
  created_at    timestamptz not null default now(),
  constraint football_fixtures_score_pair check (
    (played = false and home_goals is null and away_goals is null)
    or (played = true and home_goals is not null and away_goals is not null)
  )
);

create index if not exists football_fixtures_league_md_idx
  on public.football_fixtures (league_id, matchday);
create index if not exists football_fixtures_home_idx
  on public.football_fixtures (home_club_id, played);
create index if not exists football_fixtures_away_idx
  on public.football_fixtures (away_club_id, played);

alter table public.football_fixtures enable row level security;

drop policy if exists "football_fixtures_side_read" on public.football_fixtures;
create policy "football_fixtures_side_read"
  on public.football_fixtures
  for select
  using (
    auth.uid() = user_id
    or auth.uid() = home_user_id
    or auth.uid() = away_user_id
  );

-- ============================================================================
-- ٤) football_league_join — الانضمام + تعبئة AI + توليد الجدول
-- ============================================================================
create or replace function public.football_league_join()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid      uuid := auth.uid();
  v_club     public.football_clubs%rowtype;
  v_season   int := public.football_league_current_season();
  v_league_id uuid;
  v_league_name text;
  v_count    int;
  v_anchor   numeric;
  v_i        int;
  v_name     text;
  v_rating   int;
  v_ai_names text[] := array['Red Wolves','Thunder United','Cairo Eagles','Neon City','Shadow Wolves','Royal Magic','Pharaoh FC','Cyber United','Blue Titans','Legends FC'];
  v_teams    uuid[];
  v_rotated  uuid[];
  v_round    int;
  v_pair     int;
  v_home     uuid;
  v_away     uuid;
  v_fixtures int := 0;
begin
  if v_uid is null then
    raise exception 'football_league_join: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_league_join: الزائر ماينضمش للدوري — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_league_join: معكش نادي';
  end if;

  -- منضم بالفعل لدوري الموسم الحالي؟ رجّع معلوماته (انضمام آمن للتكرار)
  select l.id, l.name into v_league_id, v_league_name
    from public.football_leagues l
    join public.football_league_members m on m.league_id = l.id
   where m.club_id = v_club.id and l.season = v_season
   limit 1;
  if found then
    select count(*) into v_count from public.football_league_members
     where league_id = v_league_id;
    return jsonb_build_object(
      'league_id', v_league_id, 'league_name', v_league_name,
      'season', v_season, 'members', v_count, 'ai_fill', 0,
      'fixtures', (select count(*) from public.football_fixtures where league_id = v_league_id),
      'already', true);
  end if;

  -- دوّر على دوري موسم حالي لسه فيه مكان ومتولدش جدوله — بقفل صفه
  -- عشان مديرين ينضموا في نفس اللحظة ميعملوش عدد أكبر من ١٠
  select l.id into v_league_id
    from public.football_leagues l
   where l.season = v_season
     and (select count(*) from public.football_league_members m where m.league_id = l.id) < 10
     and not exists (select 1 from public.football_fixtures f where f.league_id = l.id)
   order by l.created_at
   limit 1
   for update;
  if not found then
    insert into public.football_leagues (name, season)
    values ('دوري ماجِك ' || v_season || ' – ' ||
            ((select count(*) from public.football_leagues where season = v_season) + 1),
            v_season)
    returning id, name into v_league_id, v_league_name;
  else
    select name into v_league_name from public.football_leagues where id = v_league_id;
  end if;

  -- انضمام النادي
  insert into public.football_league_members (league_id, club_id, user_id, club_name)
  values (v_league_id, v_club.id, v_uid, v_club.name)
  on conflict (league_id, club_id) do nothing;

  -- مرساة القوة: متوسط قوة أساسيين المديرين الحقيقيين في الدوري (fallback ٥٥)
  select avg(r) into v_anchor from (
    select avg(p.overall) as r
      from public.football_league_members m
      join public.football_players p on p.club_id = m.club_id and p.squad_slot is not null
     where m.league_id = v_league_id and m.user_id is not null
     group by m.club_id
  ) t;
  v_anchor := coalesce(v_anchor, 55);

  -- تعبئة النواقص بفرق AI — أسماء من القائمة الثابتة (بدون تكرار في نفس الدوري)
  select count(*) into v_count from public.football_league_members
   where league_id = v_league_id;
  v_i := v_count;
  while v_i < 10 loop
    select n into v_name from unnest(v_ai_names) as n
     where not exists (
       select 1 from public.football_league_members m
        where m.league_id = v_league_id and m.club_name = n
     )
     order by random()
     limit 1;
    v_rating := greatest(40, least(90, round(v_anchor + (random() * 10 - 5))::int));
    insert into public.football_league_members
      (league_id, club_id, user_id, club_name, ai_rating)
    values (v_league_id, gen_random_uuid(), null, v_name, v_rating);
    v_i := v_i + 1;
  end loop;

  -- توليد الجدول — طريقة الدائرة (دوري من دور واحد: ٩ جولات × ٥ مباريات)
  select array(select club_id from public.football_league_members
                where league_id = v_league_id
                order by joined_at, club_id)
    into v_teams;

  for v_round in 1..9 loop
    for v_pair in 1..5 loop
      -- تبادل الأرضية بين الجولات عشان عدالة الاستضافة
      if (v_round + v_pair) % 2 = 0 then
        v_home := v_teams[v_pair]; v_away := v_teams[11 - v_pair];
      else
        v_home := v_teams[11 - v_pair]; v_away := v_teams[v_pair];
      end if;
      insert into public.football_fixtures
        (league_id, season, matchday, home_club_id, away_club_id, home_user_id, away_user_id)
      values
        (v_league_id, v_season, v_round, v_home, v_away,
         (select user_id from public.football_league_members
           where league_id = v_league_id and club_id = v_home),
         (select user_id from public.football_league_members
           where league_id = v_league_id and club_id = v_away));
      v_fixtures := v_fixtures + 1;
    end loop;
    -- دوران الدائرة: الثابت أول عنصر، وآخر عنصر ينزل مكانه
    v_rotated := array[v_teams[1], v_teams[10]];
    for v_pair in 2..9 loop
      v_rotated := array_append(v_rotated, v_teams[v_pair]);
    end loop;
    v_teams := v_rotated;
  end loop;

  return jsonb_build_object(
    'league_id', v_league_id, 'league_name', v_league_name,
    'season', v_season, 'members', 10,
    'ai_fill', 10 - v_count, 'fixtures', v_fixtures, 'already', false);
end;
$$;

-- ============================================================================
-- ٥) football_league_play — لعب أقدم مباراة غير ملعوبة
-- ============================================================================
create or replace function public.football_league_play()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_club  public.football_clubs%rowtype;
  v_fix   public.football_fixtures%rowtype;
  v_gk    numeric; v_def numeric; v_mid numeric; v_att numeric;
  v_defn  int; v_midn int; v_attn int;
  v_mentality text; v_pressing text; v_tempo text;
  v_base  int;
  v_opp_club_id uuid;
  v_opp_user_id uuid;
  v_opp_name  text;
  v_opp_rating int;
  v_opp_att   numeric;
  v_opp_def   numeric;
  v_exp_mine  numeric;
  v_exp_opp   numeric;
  v_my_goals  int := 0;
  v_opp_goals int := 0;
  v_events    jsonb := '[]'::jsonb;
  v_minute    int;
  v_scorer    text;
  v_injury_pct int;
  v_i_am_home boolean;
  v_coins     int := 0;
  v_fixture_id uuid;
  v_league_id  uuid;
  v_matchday  int;
  v_home_goals int;
  v_away_goals int;
  v_h_club uuid; v_a_club uuid; v_h_rat int; v_a_rat int;
  v_h_goals int := 0; v_a_goals int := 0;
  v_h_att numeric; v_h_def numeric; v_a_att numeric; v_a_def numeric;
  v_m int;
  v_f public.football_fixtures%rowtype;
begin
  if v_uid is null then
    raise exception 'football_league_play: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_league_play: الزائر مايلعبش — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_league_play: معكش نادي';
  end if;

  -- التشكيلة لازم مكتملة ١١ وفيها لاعبين في كل خط (نفس عقد db/140)
  select count(*) into v_attn from public.football_players
   where club_id = v_club.id and squad_slot is not null;
  if v_attn < 11 then
    raise exception 'football_league_play: التشكيلة ناقصة (%/١١) — ظبطها في Squad', v_attn;
  end if;

  -- أقدم مباراة غير ملعوبة لمديري — بقفل الصف ضد اللعب المزدوج المتزامن
  select * into v_fix
    from public.football_fixtures
   where played = false
     and (home_club_id = v_club.id or away_club_id = v_club.id)
   order by matchday asc, created_at asc, id
   limit 1
   for update;
  if not found then
    raise exception 'football_league_play: مفيش مباراة دوري مستنية — كده خلصت موسمك 🏆';
  end if;

  v_fixture_id := v_fix.id;
  v_league_id  := v_fix.league_id;
  v_matchday   := v_fix.matchday;
  v_i_am_home   := (v_fix.home_club_id = v_club.id);
  v_opp_club_id := case when v_i_am_home then v_fix.away_club_id else v_fix.home_club_id end;
  v_opp_user_id := case when v_i_am_home then v_fix.away_user_id else v_fix.home_user_id end;

  select coalesce(nullif(c.name, ''), m.club_name) into v_opp_name
    from public.football_league_members m
    left join public.football_clubs c on c.id = m.club_id
   where m.league_id = v_fix.league_id and m.club_id = v_opp_club_id;

  v_mentality := v_club.mentality; v_pressing := v_club.pressing; v_tempo := v_club.tempo;

  -- قوة خطوطي من الأساسيين (نفس معادلة db/140)
  select
    avg(overall) filter (where public.football_position_group(position) = 'GK'),
    avg(overall) filter (where public.football_position_group(position) = 'DEF'),
    avg(overall) filter (where public.football_position_group(position) = 'MID'),
    avg(overall) filter (where public.football_position_group(position) = 'ATT'),
    count(*) filter (where public.football_position_group(position) = 'DEF'),
    count(*) filter (where public.football_position_group(position) = 'MID'),
    count(*) filter (where public.football_position_group(position) = 'ATT')
    into v_gk, v_def, v_mid, v_att, v_defn, v_midn, v_attn
    from public.football_players where club_id = v_club.id and squad_slot is not null;
  if v_defn = 0 or v_midn = 0 or v_attn = 0 then
    raise exception 'football_league_play: التشكيلة لازم فيها لاعبين في كل خط (دفاع/وسط/هجوم)';
  end if;

  v_att := v_att + case v_mentality when 'attacking' then 4 when 'defensive' then -4 else 0 end
                  + case v_pressing when 'high' then 2 when 'low' then -1 else 0 end;
  v_def := v_def + case v_mentality when 'defensive' then 4 when 'attacking' then -3 else 0 end
                  + case v_pressing when 'high' then -2 when 'low' then 1 else 0 end;
  if v_tempo = 'fast' then v_att := v_att + 1; end if;
  if v_tempo = 'slow' then v_def := v_def + 1; end if;

  v_base := round((v_gk + v_def + v_mid + v_att) / 4.0)::int;

  -- قوة الخصم: مدير حقيقي → قوة خطوطه بتكتيكه هو؛ نادي AI → ai_rating ±٣
  if v_opp_user_id is not null then
    select
      avg(overall) filter (where public.football_position_group(p.position) = 'GK'),
      avg(overall) filter (where public.football_position_group(p.position) = 'DEF'),
      avg(overall) filter (where public.football_position_group(p.position) = 'MID'),
      avg(overall) filter (where public.football_position_group(p.position) = 'ATT'),
      count(*) filter (where public.football_position_group(p.position) = 'DEF'),
      count(*) filter (where public.football_position_group(p.position) = 'MID'),
      count(*) filter (where public.football_position_group(p.position) = 'ATT'),
      max(c.mentality), max(c.pressing), max(c.tempo)
      into v_gk, v_def, v_mid, v_att, v_defn, v_midn, v_attn,
           v_mentality, v_pressing, v_tempo
      from public.football_players p
      join public.football_clubs c on c.id = p.club_id
     where p.club_id = v_opp_club_id and p.squad_slot is not null;

    if v_defn > 0 and v_midn > 0 and v_attn > 0 then
      v_att := v_att + case v_mentality when 'attacking' then 4 when 'defensive' then -4 else 0 end
                      + case v_pressing when 'high' then 2 when 'low' then -1 else 0 end;
      v_def := v_def + case v_mentality when 'defensive' then 4 when 'attacking' then -3 else 0 end
                      + case v_pressing when 'high' then -2 when 'low' then 1 else 0 end;
      if v_tempo = 'fast' then v_att := v_att + 1; end if;
      if v_tempo = 'slow' then v_def := v_def + 1; end if;
      v_opp_rating := round((v_gk + v_def + v_mid + v_att) / 4.0)::int;
      v_opp_att := v_att + (random() * 6 - 3);
      v_opp_def := v_def + (random() * 6 - 3);
    else
      -- تشكيلة الخصم ناقصة — قوة إجمالية بلا تكتيك
      select coalesce(round(avg(overall))::int, 50) into v_opp_rating
        from public.football_players where club_id = v_opp_club_id;
      v_opp_att := v_opp_rating + (random() * 6 - 3);
      v_opp_def := v_opp_rating + (random() * 6 - 3);
    end if;
  else
    select ai_rating into v_opp_rating
      from public.football_league_members
     where league_id = v_fix.league_id and club_id = v_opp_club_id;
    v_opp_rating := coalesce(v_opp_rating, 50);
    v_opp_att := v_opp_rating + (random() * 6 - 3);
    v_opp_def := v_opp_rating + (random() * 6 - 3);
  end if;

  -- المتوقع: قوة هجومك ضد دفاع الخصم (ومعكوسه) — نفس محرك db/140
  v_exp_mine := 1.25 * power(greatest(30, v_att) / greatest(30, v_opp_def), 2.2);
  v_exp_opp  := 1.25 * power(greatest(30, v_opp_att) / greatest(30, v_def), 2.2);
  v_exp_mine := least(4.5, greatest(0.3, v_exp_mine));
  v_exp_opp  := least(4.5, greatest(0.3, v_exp_opp));

  v_injury_pct := greatest(2, 8 - 2 * public.football_facility_level(v_club.id, 'medical_center'));

  for v_minute in 1..90 loop
    if random() < v_exp_mine / 90.0 then
      v_my_goals := v_my_goals + 1;
      select p.name into v_scorer
        from public.football_players p
        where p.club_id = v_club.id and p.squad_slot is not null
        order by (case public.football_position_group(p.position)
                    when 'ATT' then 3 when 'MID' then 2 when 'DEF' then 1 else 0 end
                  + random() * 2) desc
        limit 1;
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'goal', 'side', 'me',
        'text', '⚽ جول! ' || v_scorer || ' يسجّل لـ ' || v_club.name));
    end if;
    if random() < v_exp_opp / 90.0 then
      v_opp_goals := v_opp_goals + 1;
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'goal', 'side', 'opp',
        'text', '😔 جول لـ ' || coalesce(v_opp_name, 'الخصم')));
    end if;
    if random() < (case v_pressing when 'high' then 0.004 when 'low' then 0.0012 else 0.0025 end) then
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'yellow', 'side', 'me',
        'text', '🟨 كارت أصفر'));
    end if;
    if random() < v_injury_pct / 90.0 / 100.0 then
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'injury', 'side', 'me',
        'text', '🚑 إصابة لاعب — المركز الطبي بيتعامل معاها'));
    end if;
  end loop;

  v_events := v_events || jsonb_build_array(jsonb_build_object(
    'minute', 90, 'type', 'fulltime', 'side', 'none',
    'text', '📢 صافرة النهاية'));

  -- تسجيل النتيجة (منظور المدير اللاعب = دليل مكافأة db/141)
  v_home_goals := case when v_i_am_home then v_my_goals else v_opp_goals end;
  v_away_goals := case when v_i_am_home then v_opp_goals else v_my_goals end;

  update public.football_fixtures
     set home_goals = v_home_goals, away_goals = v_away_goals,
         played = true, user_id = v_uid,
         result = case when v_my_goals > v_opp_goals then 'win'
                       when v_my_goals = v_opp_goals then 'draw' else 'loss' end
   where id = v_fix.id;

  -- تحديث جدول الترتيب للطرفين
  update public.football_league_members
     set played = played + 1,
         won   = won   + (case when v_my_goals > v_opp_goals then 1 else 0 end),
         drawn = drawn + (case when v_my_goals = v_opp_goals then 1 else 0 end),
         lost  = lost  + (case when v_my_goals < v_opp_goals then 1 else 0 end),
         goals_for     = goals_for     + v_my_goals,
         goals_against = goals_against + v_opp_goals
   where league_id = v_fix.league_id and club_id = v_club.id;

  update public.football_league_members
     set played = played + 1,
         won   = won   + (case when v_opp_goals > v_my_goals then 1 else 0 end),
         drawn = drawn + (case when v_opp_goals = v_my_goals then 1 else 0 end),
         lost  = lost  + (case when v_opp_goals < v_my_goals then 1 else 0 end),
         goals_for     = goals_for     + v_opp_goals,
         goals_against = goals_against + v_my_goals
   where league_id = v_fix.league_id and club_id = v_opp_club_id;

  -- مكافأة الفوز — عبر award_coins بس (سقف ٢ فوز/يوم من db/141).
  -- البلع exception: السقف خلص / التكرار — الفوز بيتسجل من غير كوينز.
  if v_my_goals > v_opp_goals then
    begin
      select awarded into v_coins
        from public.award_coins('football_league_win', v_fixture_id::text)
      limit 1;
    exception when others then
      v_coins := 0;
    end;
  end if;

  -- نفس الجولة: مباريات AI×AI الباقية بتتحل معانا — الدوري يفضل حي (غير متزامن)
  for v_f in
    select f.* from public.football_fixtures f
     join public.football_league_members mh
       on mh.league_id = f.league_id and mh.club_id = f.home_club_id
     join public.football_league_members ma
       on ma.league_id = f.league_id and ma.club_id = f.away_club_id
     where f.league_id = v_league_id
       and f.matchday = v_matchday
       and f.played = false
       and mh.user_id is null and ma.user_id is null
     order by f.id
  loop
    v_h_club := v_f.home_club_id; v_a_club := v_f.away_club_id;
    select coalesce(ai_rating, 50) into v_h_rat from public.football_league_members
     where league_id = v_league_id and club_id = v_h_club;
    select coalesce(ai_rating, 50) into v_a_rat from public.football_league_members
     where league_id = v_league_id and club_id = v_a_club;

    v_h_att := v_h_rat + (random() * 6 - 3); v_h_def := v_h_rat + (random() * 6 - 3);
    v_a_att := v_a_rat + (random() * 6 - 3); v_a_def := v_a_rat + (random() * 6 - 3);
    v_exp_mine := least(4.5, greatest(0.3, 1.25 * power(greatest(30, v_h_att) / greatest(30, v_a_def), 2.2)));
    v_exp_opp  := least(4.5, greatest(0.3, 1.25 * power(greatest(30, v_a_att) / greatest(30, v_h_def), 2.2)));
    v_h_goals := 0; v_a_goals := 0;
    for v_m in 1..90 loop
      if random() < v_exp_mine / 90.0 then v_h_goals := v_h_goals + 1; end if;
      if random() < v_exp_opp / 90.0 then v_a_goals := v_a_goals + 1; end if;
    end loop;

    update public.football_fixtures
       set home_goals = v_h_goals, away_goals = v_a_goals, played = true
     where id = v_f.id;

    update public.football_league_members
       set played = played + 1,
           won   = won   + (case when v_h_goals > v_a_goals then 1 else 0 end),
           drawn = drawn + (case when v_h_goals = v_a_goals then 1 else 0 end),
           lost  = lost  + (case when v_h_goals < v_a_goals then 1 else 0 end),
           goals_for     = goals_for     + v_h_goals,
           goals_against = goals_against + v_a_goals
     where league_id = v_league_id and club_id = v_h_club;

    update public.football_league_members
       set played = played + 1,
           won   = won   + (case when v_a_goals > v_h_goals then 1 else 0 end),
           drawn = drawn + (case when v_a_goals = v_h_goals then 1 else 0 end),
           lost  = lost  + (case when v_a_goals < v_h_goals then 1 else 0 end),
           goals_for     = goals_for     + v_a_goals,
           goals_against = goals_against + v_h_goals
     where league_id = v_league_id and club_id = v_a_club;
  end loop;

  return jsonb_build_object(
    'fixture_id', v_fixture_id,
    'matchday', v_matchday,
    'opponent', v_opp_name,
    'my_goals', v_my_goals, 'opp_goals', v_opp_goals,
    'home_goals', v_home_goals, 'away_goals', v_away_goals,
    'result', case when v_my_goals > v_opp_goals then 'win'
                   when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    'team_rating', v_base, 'opp_rating', v_opp_rating,
    'events', v_events, 'coins', v_coins
  );
end;
$$;

-- ============================================================================
-- ٦) football_league_standings — الترتيب (للدوري بتاعي أو دوري محدد)
-- ============================================================================
create or replace function public.football_league_standings(p_league_id uuid default null)
returns table(
  rank          bigint,
  club_id       uuid,
  club_name     text,
  is_ai         boolean,
  played        int,
  won           int,
  drawn         int,
  lost          int,
  goals_for     int,
  goals_against int,
  goals_diff    int,
  points        int
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid        uuid := auth.uid();
  v_league_id  uuid := p_league_id;
begin
  if v_uid is null then
    raise exception 'football_league_standings: لازم تكون داخل بحسابك';
  end if;

  -- من غير معرّف: دوري موسمي الحالي أنا
  if v_league_id is null then
    select m.league_id into v_league_id
      from public.football_league_members m
      join public.football_leagues l on l.id = m.league_id
     where m.user_id = v_uid
       and l.season = public.football_league_current_season()
     limit 1;
  end if;

  if v_league_id is null then
    return; -- مش منضم — مفيش ترتيب
  end if;

  return query
    with rows_ as (
      select m.*,
             coalesce(nullif(c.name, ''), m.club_name, 'فريق AI') as disp_name,
             (m.goals_for - m.goals_against) as gd
        from public.football_league_members m
        left join public.football_clubs c on c.id = m.club_id
       where m.league_id = v_league_id
    )
    select
      row_number() over (
        order by r.points desc, r.gd desc, r.goals_for desc, r.disp_name
      )::bigint,
      r.club_id, r.disp_name, (r.user_id is null),
      r.played, r.won, r.drawn, r.lost,
      r.goals_for, r.goals_against, r.gd, r.points
      from rows_ r
     order by r.points desc, r.gd desc, r.goals_for desc, r.disp_name;
end;
$$;

-- ----------------------------------------------------------------------------
-- الصلاحيات: revoke من public + grant لـ authenticated (نفس نمط db/137–140)
-- ----------------------------------------------------------------------------
revoke all on function public.football_league_current_season() from public;
revoke all on function public.football_league_join() from public;
revoke all on function public.football_league_play() from public;
revoke all on function public.football_league_standings(uuid) from public;

grant execute on function public.football_league_current_season() to authenticated;
grant execute on function public.football_league_join() to authenticated;
grant execute on function public.football_league_play() to authenticated;
grant execute on function public.football_league_standings(uuid) to authenticated;

COMMIT;
