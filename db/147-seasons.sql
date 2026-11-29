-- ============================================================================
-- 147 — OSM Magicly Edition 🌍 محرك المواسم والعالم الثابت.
-- التاريخ: ديسمبر ٢٠٢٦.
--
-- العالم الثابت (خيالي واقعي — قرار المستخدم):
--   - الدرجة ١ «دوري النيل الممتاز»: ١٨ نادي بطابع مصري من تأليفنا (قوة 50–72).
--   - الدرجة ٢ «دوري القارات»: ١٨ نادي عالمي الخلط خيالي (قوة 42–60).
--   - السييد ثابت هنا ومكرر في lib/games/football-season.ts — والاختبارات
--     بتقارن الملفين عنصر بعنصر.
--
-- موسم المدير = ناديه + نوادي العالم الثابتة:
--   - football_seasons: موسم المستخدم التسلسلي (number) في درجة (tier).
--   - football_season_clubs: جدول الترتيب — النقاط عمود مولّد (نفس عقد db/142).
--   - مباريات المستخدم بتتخزن في football_fixtures الموجود (db/142) مع
--     metadata jsonb فيها season_id + matchday — عشان مكافأة
--     award_coins('football_league_win') تشتغل من غير ما نلمس award_coins.
--     (⚠️ عمود metadata + توسيع جولات 1..9 → 1..17 إضافة آمنة متوافقة مع
--     db/142 — جولات الدوري الأونلاين ١..٩ لسه صالحة).
--     هوية النوادي في الـ fixtures عبر club_uid توليدي (مش الـ id الحقيقي
--     لنادي المدير) — عشان football_league_play بتاع db/142 مايلتقطش
--     مباريات الموسم بالغلط (بيختار أي fixture بـ home/away_club_id = ناديه).
--   - نتايج AI×AI بتتحسب مباشرة في football_season_clubs (أزواج عشوائية
--     من الباقين كل جولة — احتمالات/إيموجي زي db/142).
--
-- 💰 عقد الاقتصاد: المكافأة الوحيدة فوز الجولة عبر
--    select awarded from public.award_coins('football_league_win', fixture_id)
--    — نفس قاعدة db/141 (١٥ كوين، سقف ٢/يوم) بدون أي تعديل عليها.
--
-- ⚠️ ممنوع تعديل أي دالة/جدول موجود في db/137–146 — الملف ده إضافات بس
--    (أ alters آمنة additive على football_fixtures).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_world_clubs — العالم الثابت (سييد 36 نادي: 18 لكل درجة)
--    id نصي ثابت عشان السييد يتزامن مع lib/games/football-season.ts.
-- ----------------------------------------------------------------------------
create table if not exists public.football_world_clubs (
  id              text primary key,
  tier            int  not null check (tier in (1, 2)),
  name            text not null unique,
  short_name      text not null,
  base_rating     int  not null check (base_rating between 30 and 99),
  primary_color   text not null default '#7c3aed'
                  check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  secondary_color text not null default '#f59e0b'
                  check (secondary_color ~ '^#[0-9a-fA-F]{6}$')
);

alter table public.football_world_clubs enable row level security;

drop policy if exists "football_world_clubs_read" on public.football_world_clubs;
create policy "football_world_clubs_read"
  on public.football_world_clubs
  for select
  using (true);

-- السييد الثابت — درجة ١: دوري النيل الممتاز (طابع مصري خيالي، قوة 50–72 متدرجة)
insert into public.football_world_clubs (id, tier, name, short_name, base_rating, primary_color, secondary_color) values
  ('wc-t1-01', 1, 'نسور القاهرة',       'نسور',  72, '#c81e1e', '#111827'),
  ('wc-t1-02', 1, 'صقور الإسكندرية',    'صقور',  70, '#0ea5e9', '#0f172a'),
  ('wc-t1-03', 1, 'غزل المحلة',         'غزل',   68, '#f59e0b', '#1f2937'),
  ('wc-t1-04', 1, 'طرطاعة بورسعيد',     'طرطاع', 66, '#16a34a', '#dc2626'),
  ('wc-t1-05', 1, 'أبو الهول الجيزة',   'هول',   65, '#eab308', '#0f172a'),
  ('wc-t1-06', 1, 'وادي الذهب أسيوط',   'ذهب',   63, '#d97706', '#111827'),
  ('wc-t1-07', 1, 'ملوك الأقصر',        'ملوك',  62, '#7c3aed', '#fbbf24'),
  ('wc-t1-08', 1, 'أسود طنطا',          'أسود',  60, '#15803d', '#fde047'),
  ('wc-t1-09', 1, 'رياح السويس',        'رياح',  58, '#06b6d4', '#1e293b'),
  ('wc-t1-10', 1, 'مراكب أسوان',        'مراكب', 57, '#b45309', '#facc15'),
  ('wc-t1-11', 1, 'عيون الفيوم',        'عيون',  55, '#0d9488', '#134e4a'),
  ('wc-t1-12', 1, 'نسيم دمياط',         'نسيم',  54, '#22c55e', '#0f172a'),
  ('wc-t1-13', 1, 'شباب المنوفية',      'شباب',  53, '#dc2626', '#f8fafc'),
  ('wc-t1-14', 1, 'نجوم بني سويف',      'نجوم',  52, '#8b5cf6', '#fde68a'),
  ('wc-t1-15', 1, 'شفق قنا',            'شفق',   51, '#be123c', '#1f2937'),
  ('wc-t1-16', 1, 'واحة سيوة',          'واحة',  50, '#14b8a6', '#f5f5f4'),
  ('wc-t1-17', 1, 'مرجان البحر الأحمر', 'مرجان', 50, '#0891b2', '#ecfeff'),
  ('wc-t1-18', 1, 'دروب الوادي الجديد', 'دروب',  50, '#84cc16', '#1c1917')
on conflict (id) do update set
  tier = excluded.tier, name = excluded.name, short_name = excluded.short_name,
  base_rating = excluded.base_rating, primary_color = excluded.primary_color,
  secondary_color = excluded.secondary_color;

-- السييد الثابت — درجة ٢: دوري القارات (عالمي خيالي، قوة 42–60)
insert into public.football_world_clubs (id, tier, name, short_name, base_rating, primary_color, secondary_color) values
  ('wc-t2-01', 2, 'Neon City',      'NEO',  60, '#22d3ee', '#0f172a'),
  ('wc-t2-02', 2, 'Royal Magic',    'ROY',  59, '#8b5cf6', '#facc15'),
  ('wc-t2-03', 2, 'Osaka Blades',   'OSA',  58, '#ef4444', '#111827'),
  ('wc-t2-04', 2, 'Berlin Iron',    'BER',  57, '#9ca3af', '#111827'),
  ('wc-t2-05', 2, 'Vesuvio FC',     'VES',  56, '#38bdf8', '#1e3a8a'),
  ('wc-t2-06', 2, 'Atlas Warriors', 'ATL',  55, '#16a34a', '#dc2626'),
  ('wc-t2-07', 2, 'Oslo Polar',     'OSL',  54, '#e0f2fe', '#0369a1'),
  ('wc-t2-08', 2, 'Dubai Falcons',  'DXB',  53, '#ca8a04', '#0f172a'),
  ('wc-t2-09', 2, 'Rio Samba',      'RIO',  52, '#facc15', '#16a34a'),
  ('wc-t2-10', 2, 'NY Metro',       'NYM',  51, '#2563eb', '#f87171'),
  ('wc-t2-11', 2, 'London Fog',     'LDN',  50, '#94a3b8', '#0f172a'),
  ('wc-t2-12', 2, 'Andes FC',       'AND',  49, '#f97316', '#7c2d12'),
  ('wc-t2-13', 2, 'Sahara Stars',   'SAH',  48, '#eab308', '#7c2d12'),
  ('wc-t2-14', 2, 'Tokyo Ronin',    'TKY',  47, '#e11d48', '#1f2937'),
  ('wc-t2-15', 2, 'Viking Nord',    'VIK',  46, '#0ea5e9', '#f8fafc'),
  ('wc-t2-16', 2, 'Safari Kings',   'SAF',  45, '#f59e0b', '#065f46'),
  ('wc-t2-17', 2, 'Ocean Drive',    'OCN',  44, '#06b6d4', '#164e63'),
  ('wc-t2-18', 2, 'Moon Base FC',   'MOON', 42, '#a5b4fc', '#1e1b4b')
on conflict (id) do update set
  tier = excluded.tier, name = excluded.name, short_name = excluded.short_name,
  base_rating = excluded.base_rating, primary_color = excluded.primary_color,
  secondary_color = excluded.secondary_color;

-- ----------------------------------------------------------------------------
-- ٢) football_fixtures (db/142) — إضافات آمنة للمواسم:
--    metadata jsonb (season_id + matchday) + جولات ١..١٧ (الدوري الأونلاين
--    بتاعه ١..٩ ومازال صالح تحت الحد الجديد).
-- ----------------------------------------------------------------------------
alter table public.football_fixtures
  add column if not exists metadata jsonb not null default '{}'::jsonb;

-- الحد القديم (inline في db/142 بياخد اسم تلقائي) — بنستبدله بحد ١..١٧
alter table public.football_fixtures drop constraint if exists football_fixtures_matchday_check;
alter table public.football_fixtures
  add constraint football_fixtures_matchday_check check (matchday between 1 and 17);

create index if not exists football_fixtures_metadata_season_idx
  on public.football_fixtures ((metadata->>'season_id'), matchday);

-- ----------------------------------------------------------------------------
-- ٣) football_seasons — مواسم المدير (مالك-بس)
-- ----------------------------------------------------------------------------
create table if not exists public.football_seasons (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  number     int  not null check (number >= 1),          -- موسم المستخدم التسلسلي
  tier       int  not null check (tier in (1, 2)),       -- ١ النيل الممتاز / ٢ القارات
  status     text not null default 'active' check (status in ('active','done')),
  matchday   int  not null default 1 check (matchday between 1 and 17),
  champion   text,                                        -- بطل الموسم (بعد الختام)
  user_rank  int,                                         -- مركز نادي المدير النهائي
  outcome    text check (outcome in ('promoted','relegated')),  -- ترقية/هبوط بعد الختام
  created_at timestamptz not null default now(),
  unique (user_id, number)
);

alter table public.football_seasons enable row level security;

drop policy if exists "football_seasons_owner_all" on public.football_seasons;
create policy "football_seasons_owner_all"
  on public.football_seasons
  for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- ٤) football_season_clubs — جدول الترتيب لكل موسم
--    النقاط عمود مولّد (فوز×٣ + تعادل×١) — مستحيل ينحرف عن النتائج (نفس db/142).
--    club_uid: هوية توليدية للنادي في football_fixtures — لنادي المدير كمان
--    توليدي (مش id ناديه الحقيقي) عشان football_league_play (db/142) مايلتقطش
--    مباريات الموسم بالغلط.
-- ----------------------------------------------------------------------------
create table if not exists public.football_season_clubs (
  season_id     uuid not null references public.football_seasons(id) on delete cascade,
  club_name     text not null,
  is_user       boolean not null default false,
  user_club_id  uuid,                                    -- id نادي المدير الحقيقي (لو is_user)
  club_uid      uuid not null default gen_random_uuid(), -- هوية المباريات في fixtures
  base_rating   int  not null check (base_rating between 30 and 99),
  played        int  not null default 0 check (played >= 0),
  won           int  not null default 0 check (won   >= 0),
  drawn         int  not null default 0 check (drawn >= 0),
  lost          int  not null default 0 check (lost  >= 0),
  goals_for     int  not null default 0 check (goals_for >= 0),
  goals_against int  not null default 0 check (goals_against >= 0),
  points        int generated always as (won * 3 + drawn) stored,
  primary key (season_id, club_name)                    -- unique(season_id, club_name)
);

alter table public.football_season_clubs enable row level security;

drop policy if exists "football_season_clubs_owner_read" on public.football_season_clubs;
create policy "football_season_clubs_owner_read"
  on public.football_season_clubs
  for select
  using (exists (
    select 1 from public.football_seasons s
     where s.id = season_id and s.user_id = auth.uid()
  ));

-- ----------------------------------------------------------------------------
-- ٥) دوال مساعدة
-- ----------------------------------------------------------------------------

-- اسم الدرجة الثابت — نفس TWO_TIERS في lib/games/football-season.ts
create or replace function public.football_tier_league_name(p_tier int)
returns text
language sql
stable
set search_path = public, pg_catalog
as $$
  select case when p_tier = 1 then 'دوري النيل الممتاز' else 'دوري القارات' end;
$$;

-- فتح موسم جديد لمدير logged-in: صف الموسم + نوادي العالم + جدول 17 جولة.
-- الحارس الداخلي: مفيش موسم active — والرقم التسلسلي = آخر موسم + ١.
create or replace function public.football_season_open(p_number int, p_tier int)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid        uuid := auth.uid();
  v_club       public.football_clubs%rowtype;
  v_season_id  uuid;
  v_league_id  uuid;
  v_my_uid     uuid;      -- هوية نادي المدير في fixtures (توليدية)
  v_squad_avg  int;
  v_round      int := 0;
  v_opp        record;
begin
  if v_uid is null then
    raise exception 'football_season_open: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_season_open: الزائر مايفتحش موسم — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_season_open: معكش نادي';
  end if;
  if exists (select 1 from public.football_seasons where user_id = v_uid and status = 'active') then
    raise exception 'football_season_open: عندك موسم شغّال — كمّله الأول';
  end if;

  -- مرساة قوة نادي المدير (متوسط الأساسيين — fallback ٥٠)
  select coalesce(round(avg(overall))::int, 50) into v_squad_avg
    from public.football_players
   where club_id = v_club.id and squad_slot is not null;

  insert into public.football_seasons (user_id, number, tier)
  values (v_uid, p_number, p_tier)
  returning id into v_season_id;

  -- نادي المدير في الجدول
  insert into public.football_season_clubs
    (season_id, club_name, is_user, user_club_id, base_rating)
  values (v_season_id, v_club.name, true, v_club.id, v_squad_avg)
  returning club_uid into v_my_uid;

  -- نوادي العالم الثابتة للدرجة — كلهم في الجدول (قوتهم الثابتة هي اللي تتستخدم)
  insert into public.football_season_clubs
    (season_id, club_name, is_user, user_club_id, base_rating)
  select v_season_id, w.name, false, null, w.base_rating
    from public.football_world_clubs w
   where w.tier = p_tier;

  -- دوري إرسال (sentinel) في football_leagues عشان FK الـ fixtures —
  -- season = -1 عشان انضمام الدوري الأونلاين (db/142) مايبوّصش عليه أبدًا.
  insert into public.football_leagues (name, season)
  values (public.football_tier_league_name(p_tier) || ' — الموسم ' || p_number || ' — ' || v_club.name, -1)
  returning id into v_league_id;

  -- جدول 17 جولة (round-robin single من منظور المدير): 17 خصم من نوادي العالم
  -- (خلطة عشوائية كل موسم — مباراة واحدة كل جولة، أرضية متبادلة). مباريات
  -- AI×AI بتتحل عشوائي وقت اللعب — مش متولدة مسبقًا.
  for v_opp in
    select c.club_uid, c.club_name
      from public.football_season_clubs c
     where c.season_id = v_season_id and not c.is_user
     order by random()
     limit 17
  loop
    v_round := v_round + 1;
    insert into public.football_fixtures
      (league_id, season, matchday, home_club_id, away_club_id,
       home_user_id, away_user_id, metadata)
    values (
      v_league_id, p_number, v_round,
      case when v_round % 2 = 1 then v_my_uid else v_opp.club_uid end,
      case when v_round % 2 = 1 then v_opp.club_uid else v_my_uid end,
      case when v_round % 2 = 1 then v_uid else null end,
      case when v_round % 2 = 1 then null else v_uid end,
      jsonb_build_object('season_id', v_season_id, 'matchday', v_round));
  end loop;

  return v_season_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- ٦) football_season_join — فتح موسم 1 في دوري النيل الممتاز
--    (أو تكملة التسلسل بالدرجة المحددة من ترقية/هبوط آخر موسم)
-- ----------------------------------------------------------------------------
create or replace function public.football_season_join()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid       uuid := auth.uid();
  v_club      public.football_clubs%rowtype;
  v_number    int;
  v_tier      int := 1;
  v_prev_tier int;
  v_prev_rank int;
  v_season_id uuid;
  v_clubs     int;
  v_fixtures int;
begin
  if v_uid is null then
    raise exception 'football_season_join: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_season_join: الزائر ماينضمش لموسم — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_season_join: معكش نادي';
  end if;

  -- مرفوض: مدير عنده موسم شغّال — لازم يكمّله الأول
  if exists (select 1 from public.football_seasons where user_id = v_uid and status = 'active') then
    raise exception 'football_season_join: عندك موسم شغّال — كمّله الأول';
  end if;

  v_number := coalesce((select max(number) from public.football_seasons where user_id = v_uid), 0) + 1;

  -- الدرجة: موسم ١ = النيل الممتاز؛ بعدها حسب نهاية الأخير (ترقية/هبوط/ثبات)
  if v_number > 1 then
    select tier, user_rank into v_prev_tier, v_prev_rank
      from public.football_seasons
     where user_id = v_uid and number = v_number - 1;
    v_tier := case
      when v_prev_tier = 1 and coalesce(v_prev_rank, 9) >= 15 then 2
      when v_prev_tier = 2 and coalesce(v_prev_rank, 9) <= 4 then 1
      else coalesce(v_prev_tier, 1)
    end;
  end if;

  v_season_id := public.football_season_open(v_number, v_tier);

  select count(*) into v_clubs from public.football_season_clubs where season_id = v_season_id;
  select count(*) into v_fixtures from public.football_fixtures
   where metadata->>'season_id' = v_season_id::text;

  return jsonb_build_object(
    'season_id', v_season_id,
    'number', v_number,
    'tier', v_tier,
    'league_name', public.football_tier_league_name(v_tier),
    'clubs', v_clubs,
    'fixtures', v_fixtures);
end;
$$;

-- ----------------------------------------------------------------------------
-- ٧) football_season_status — الموسم الحالي: الترتيب + الجولة + ماتشك الجاي
--    + آخر ٥ نتايج + تاريخ مواسمك (بطل/ترقية/هبوط)
-- ----------------------------------------------------------------------------
create or replace function public.football_season_status()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid      uuid := auth.uid();
  v_season   public.football_seasons%rowtype;
  v_my_color text;
  v_standings jsonb;
  v_next      jsonb;
  v_last      jsonb;
  v_history   jsonb;
begin
  if v_uid is null then
    raise exception 'football_season_status: لازم تكون داخل بحسابك';
  end if;

  select primary_color into v_my_color from public.football_clubs where user_id = v_uid;

  -- الموسم الشغّال الأول — وإلا آخر موسم مختوم
  select * into v_season
    from public.football_seasons
   where user_id = v_uid
   order by (status = 'active') desc, number desc
   limit 1;

  if not found then
    return jsonb_build_object(
      'season', null, 'standings', '[]'::jsonb,
      'next', null, 'last_results', '[]'::jsonb, 'history', '[]'::jsonb);
  end if;

  -- الترتيب: نقاط ← فارق ← له ← الاسم (مع ألوان نوادي العالم للعرض)
  select coalesce(jsonb_agg(row_obj order by points desc, gd desc, gf desc, club_name), '[]'::jsonb)
    into v_standings
    from (
      select jsonb_build_object(
               'rank', row_number() over (
                 order by c.points desc, (c.goals_for - c.goals_against) desc,
                          c.goals_for desc, c.club_name),
               'club_name', c.club_name, 'is_user', c.is_user,
               'short_name', coalesce(w.short_name, left(c.club_name, 2)),
               'played', c.played, 'won', c.won, 'drawn', c.drawn, 'lost', c.lost,
               'goals_for', c.goals_for, 'goals_against', c.goals_against,
               'goals_diff', c.goals_for - c.goals_against, 'points', c.points,
               'base_rating', c.base_rating,
               'primary_color', coalesce(w.primary_color, mc.primary_color, '#7c3aed'),
               'secondary_color', coalesce(w.secondary_color, mc.secondary_color, '#f59e0b')
             ) as row_obj,
             c.points as points, (c.goals_for - c.goals_against) as gd,
             c.goals_for as gf, c.club_name as club_name
        from public.football_season_clubs c
        left join public.football_world_clubs w on w.name = c.club_name
        left join lateral (
          select primary_color, secondary_color
            from public.football_clubs where user_id = v_uid
        ) mc on c.is_user
       where c.season_id = v_season.id
    ) t;

  -- ماتشك الجاي (لو الموسم شغّال)
  if v_season.status = 'active' then
    select jsonb_build_object(
             'matchday', f.matchday,
             'opponent', oc.club_name,
             'opponent_color', coalesce(w.primary_color, v_my_color, '#94a3b8'),
             'home', (f.home_user_id = v_uid),
             'opp_base_rating', oc.base_rating)
      into v_next
      from public.football_fixtures f
      join public.football_season_clubs oc
        on oc.season_id = v_season.id
       and oc.club_uid = (case when f.home_user_id = v_uid then f.away_club_id else f.home_club_id end)
      left join public.football_world_clubs w on w.name = oc.club_name
     where f.metadata->>'season_id' = v_season.id::text
       and f.played = false
       and (f.home_user_id = v_uid or f.away_user_id = v_uid)
     order by f.matchday
     limit 1;
  else
    v_next := null;
  end if;

  -- آخر ٥ نتايج
  select coalesce(jsonb_agg(obj), '[]'::jsonb) into v_last
    from (
      select jsonb_build_object(
               'matchday', f.matchday,
               'opponent', oc.club_name,
               'my_goals', case when f.home_user_id = v_uid then f.home_goals else f.away_goals end,
               'opp_goals', case when f.home_user_id = v_uid then f.away_goals else f.home_goals end,
               'result', f.result) as obj
        from public.football_fixtures f
        join public.football_season_clubs oc
          on oc.season_id = v_season.id
         and oc.club_uid = (case when f.home_user_id = v_uid then f.away_club_id else f.home_club_id end)
       where f.metadata->>'season_id' = v_season.id::text
         and f.played = true
         and (f.home_user_id = v_uid or f.away_user_id = v_uid)
       order by f.matchday desc
       limit 5
    ) t2;

  -- تاريخ مواسمك المختومة
  select coalesce(jsonb_agg(obj order by (obj->>'number')::int desc), '[]'::jsonb) into v_history
    from (
      select jsonb_build_object(
               'number', s.number, 'tier', s.tier, 'status', s.status,
               'champion', s.champion, 'user_rank', s.user_rank, 'outcome', s.outcome) as obj
        from public.football_seasons s
       where s.user_id = v_uid and s.status = 'done'
    ) t3;

  return jsonb_build_object(
    'season', jsonb_build_object(
      'id', v_season.id,
      'number', v_season.number,
      'tier', v_season.tier,
      'status', v_season.status,
      'matchday', v_season.matchday,
      'league_name', public.football_tier_league_name(v_season.tier),
      'champion', v_season.champion,
      'user_rank', v_season.user_rank,
      'outcome', v_season.outcome),
    'standings', v_standings,
    'next', v_next,
    'last_results', v_last,
    'history', v_history);
end;
$$;

-- ----------------------------------------------------------------------------
-- ٨) football_season_play — جولتك الحالية: محاكاة ماتشك + حل باقي الجولة
--    (أزواج عشوائية من نوادي العالم الباقية) + تحديث الجداول + مكافأة الفوز
--    عبر award_coins('football_league_win') بس — وختام الموسم عند الجولة 17:
--    بطل + كأس + ترقية/هبوط + فتح موسم جديد تلقائيًا.
-- ----------------------------------------------------------------------------
create or replace function public.football_season_play()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_club  public.football_clubs%rowtype;
  v_season public.football_seasons%rowtype;
  v_fix   public.football_fixtures%rowtype;
  v_i_am_home boolean;
  v_opp_uid  uuid;
  v_opp      public.football_season_clubs%rowtype;
  v_gk    numeric; v_def numeric; v_mid numeric; v_att numeric;
  v_defn  int; v_midn int; v_attn int;
  v_mentality text; v_pressing text; v_tempo text;
  v_base  int;
  v_opp_rating int;
  v_opp_att  numeric; v_opp_def numeric;
  v_exp_mine numeric; v_exp_opp numeric;
  v_my_goals  int := 0;
  v_opp_goals int := 0;
  v_events    jsonb := '[]'::jsonb;
  v_minute    int;
  v_scorer    text;
  v_injury_pct int;
  v_home_goals int;
  v_away_goals int;
  v_coins     int := 0;
  v_others    jsonb := '[]'::jsonb;
  -- أزواج AI×AI
  v_names     text[];
  v_ratings   int[];
  v_pair      int;
  v_h_name text; v_a_name text;
  v_h_rat int;    v_a_rat int;
  v_h_att numeric; v_h_def numeric; v_a_att numeric; v_a_def numeric;
  v_exp_h numeric; v_exp_a numeric;
  v_hg int; v_ag int;
  v_m int;
  -- الختام
  v_done       boolean := false;
  v_rank       int;
  v_champion   text;
  v_outcome    text;
  v_next_tier  int;
  v_new_season_id uuid;
begin
  if v_uid is null then
    raise exception 'football_season_play: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_season_play: الزائر مايلعبش — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_season_play: معكش نادي';
  end if;
  perform public.football_state_refresh(v_club.id);

  -- التشكيلة لازم مكتملة ١١ وفيها لاعبين في كل خط (نفس عقد db/140)
  select count(*) into v_attn from public.football_players
   where club_id = v_club.id and squad_slot is not null;
  if v_attn < 11 then
    raise exception 'football_season_play: التشكيلة ناقصة (%/١١) — ظبطها في Squad', v_attn;
  end if;

  -- الموسم الشغّال بقفل الصف ضد اللعب المزدوج المتزامن
  select * into v_season
    from public.football_seasons
   where user_id = v_uid and status = 'active'
   order by number desc
   limit 1
   for update;
  if not found then
    raise exception 'football_season_play: مفيش موسم شغّال — انضم الأول';
  end if;

  -- مباراة جولتك الحالية (مخزّنة في football_fixtures بـ metadata الموسم)
  select * into v_fix
    from public.football_fixtures
   where metadata->>'season_id' = v_season.id::text
     and matchday = v_season.matchday
     and played = false
     and (home_user_id = v_uid or away_user_id = v_uid)
   order by id
   limit 1
   for update;
  if not found then
    raise exception 'football_season_play: مفيش مباراة مستنية للجولة دي';
  end if;

  v_i_am_home := (v_fix.home_user_id = v_uid);
  v_opp_uid   := case when v_i_am_home then v_fix.away_club_id else v_fix.home_club_id end;

  select * into v_opp
    from public.football_season_clubs
   where season_id = v_season.id and club_uid = v_opp_uid;
  if not found then
    raise exception 'football_season_play: خصم الجولة مش موجود';
  end if;

  -- قوة خطوطي من الأساسيين + تكتيك ناديك (نفس معادلة db/140)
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
    raise exception 'football_season_play: التشكيلة لازم فيها لاعبين في كل خط (دفاع/وسط/هجوم)';
  end if;

  v_mentality := v_club.mentality; v_pressing := v_club.pressing; v_tempo := v_club.tempo;
  v_att := v_att + case v_mentality when 'attacking' then 4 when 'defensive' then -4 else 0 end
                  + case v_pressing when 'high' then 2 when 'low' then -1 else 0 end;
  v_def := v_def + case v_mentality when 'defensive' then 4 when 'attacking' then -3 else 0 end
                  + case v_pressing when 'high' then -2 when 'low' then 1 else 0 end;
  if v_tempo = 'fast' then v_att := v_att + 1; end if;
  if v_tempo = 'slow' then v_def := v_def + 1; end if;

  v_base := round((v_gk + v_def + v_mid + v_att) / 4.0)::int;
  -- حالة الفريق: لياقة/معنويات الأساسيين (٩٢٪–١٠٠٪) — OSM-core db/146
  v_base := public.football_condition_adjust(v_club.id, v_base)::int;

  -- الخصم: قوة نادي العالم الثابتة ±٣ + تكتيك AI ثابت متوازن (بدون تعديلات)
  v_opp_rating := greatest(30, v_opp.base_rating + floor(random() * 7 - 3)::int);
  v_opp_att := v_opp_rating + (random() * 6 - 3);
  v_opp_def := v_opp_rating + (random() * 6 - 3);

  -- المتوقع: قوة هجومك ضد دفاع الخصم (ومعكوسه) — نفس محرك db/140
  v_exp_mine := 1.25 * power(greatest(30, v_att) / greatest(30, v_opp_def), 2.2);
  v_exp_opp  := 1.25 * power(greatest(30, v_opp_att) / greatest(30, v_def), 2.2);
  v_exp_mine := least(4.5, greatest(0.3, v_exp_mine));
  v_exp_opp  := least(4.5, greatest(0.3, v_exp_opp));

  v_injury_pct := greatest(2, 8 - 2 * public.football_facility_level(v_club.id, 'medical_center'));

  -- محاكاة ٩٠ دقيقة — نفس روح football_match_play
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
        'text', '⚽ جول! ' || coalesce(v_scorer, 'لاعب') || ' يسجّل لـ ' || v_club.name));
    end if;
    if random() < v_exp_opp / 90.0 then
      v_opp_goals := v_opp_goals + 1;
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'goal', 'side', 'opp',
        'text', '😔 جول لـ ' || v_opp.club_name));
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

  -- تحديث جدول الموسم: صفّي + صف الخصم
  update public.football_season_clubs
     set played = played + 1,
         won   = won   + (case when v_my_goals > v_opp_goals then 1 else 0 end),
         drawn = drawn + (case when v_my_goals = v_opp_goals then 1 else 0 end),
         lost  = lost  + (case when v_my_goals < v_opp_goals then 1 else 0 end),
         goals_for     = goals_for     + v_my_goals,
         goals_against = goals_against + v_opp_goals
   where season_id = v_season.id and club_name = v_club.name;

  update public.football_season_clubs
     set played = played + 1,
         won   = won   + (case when v_opp_goals > v_my_goals then 1 else 0 end),
         drawn = drawn + (case when v_opp_goals = v_my_goals then 1 else 0 end),
         lost  = lost  + (case when v_opp_goals < v_my_goals then 1 else 0 end),
         goals_for     = goals_for     + v_opp_goals,
         goals_against = goals_against + v_my_goals
   where season_id = v_season.id and club_name = v_opp.club_name;

  -- مكافأة الفوز — عبر award_coins بس (سقف ٢ فوز/يوم من db/141).
  -- البلع exception: السقف خلص / التكرار — الفوز بيتسجل من غير كوينز.
  if v_my_goals > v_opp_goals then
    begin
      select awarded into v_coins
        from public.award_coins('football_league_win', v_fix.id::text)
      limit 1;
    exception when others then
      v_coins := 0;
    end;
  end if;

  -- 🤖 باقي مباريات الجولة: أزواج عشوائية من نوادي العالم الباقية
  --    (17 نادي ← ٨ أزواج + واحد يستريح) — نتايجهم احتمالات/إيموجي زي db/142
  select array_agg(club_name), array_agg(base_rating)
    into v_names, v_ratings
    from (
      select club_name, base_rating
        from public.football_season_clubs
       where season_id = v_season.id
         and is_user = false
         and club_uid <> v_opp_uid
       order by random()
    ) t;

  for v_pair in 1..8 loop
    v_h_name := v_names[v_pair * 2 - 1]; v_h_rat := v_ratings[v_pair * 2 - 1];
    v_a_name := v_names[v_pair * 2];     v_a_rat := v_ratings[v_pair * 2];

    v_h_att := greatest(30, v_h_rat) + (random() * 6 - 3);
    v_h_def := greatest(30, v_h_rat) + (random() * 6 - 3);
    v_a_att := greatest(30, v_a_rat) + (random() * 6 - 3);
    v_a_def := greatest(30, v_a_rat) + (random() * 6 - 3);
    v_exp_h := least(4.5, greatest(0.3, 1.25 * power(v_h_att / v_a_def, 2.2)));
    v_exp_a := least(4.5, greatest(0.3, 1.25 * power(v_a_att / v_h_def, 2.2)));
    v_hg := 0; v_ag := 0;
    for v_m in 1..90 loop
      if random() < v_exp_h / 90.0 then v_hg := v_hg + 1; end if;
      if random() < v_exp_a / 90.0 then v_ag := v_ag + 1; end if;
    end loop;

    update public.football_season_clubs
       set played = played + 1,
           won   = won   + (case when v_hg > v_ag then 1 else 0 end),
           drawn = drawn + (case when v_hg = v_ag then 1 else 0 end),
           lost  = lost  + (case when v_hg < v_ag then 1 else 0 end),
           goals_for     = goals_for     + v_hg,
           goals_against = goals_against + v_ag
     where season_id = v_season.id and club_name = v_h_name;

    update public.football_season_clubs
       set played = played + 1,
           won   = won   + (case when v_ag > v_hg then 1 else 0 end),
           drawn = drawn + (case when v_ag = v_hg then 1 else 0 end),
           lost  = lost  + (case when v_ag < v_hg then 1 else 0 end),
           goals_for     = goals_for     + v_ag,
           goals_against = goals_against + v_hg
     where season_id = v_season.id and club_name = v_a_name;

    v_others := v_others || jsonb_build_array(jsonb_build_object(
      'home', v_h_name, 'away', v_a_name, 'home_goals', v_hg, 'away_goals', v_ag));
  end loop;

  -- OSM-core: تحديث حالة اللاعبين بعد الماتش + XP المدير (نفس db/142)
  perform public.football_state_after_match(v_club.id,
    case when v_my_goals > v_opp_goals then 'win' when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    v_my_goals, v_opp_goals);

  -- 🏁 التقدّم: جولة 17 = ختام الموسم (بطل + ترقية/هبوط + موسم جديد تلقائي)
  if v_season.matchday >= 17 then
    v_done := true;

    select rnk into v_rank from (
      select club_name,
             row_number() over (
               order by points desc, (goals_for - goals_against) desc,
                        goals_for desc, club_name) as rnk
        from public.football_season_clubs
       where season_id = v_season.id
    ) t
    where t.club_name = v_club.name;

    select club_name into v_champion
      from public.football_season_clubs
     where season_id = v_season.id
     order by points desc, (goals_for - goals_against) desc, goals_for desc, club_name
     limit 1;

    -- آخر ٤ في الدرجة ينزلوا (١←٢) — وأول ٤ في الدرجة التانية يطلعوا (٢←١)
    update public.football_seasons
       set status = 'done', champion = v_champion, user_rank = v_rank,
           outcome = case
             when tier = 1 and v_rank >= 15 then 'relegated'
             when tier = 2 and v_rank <= 4 then 'promoted'
             else null end
     where id = v_season.id;

    -- ناديك بطل؟ → كأس الدوري في football_trophies (نفس عقد db/146b)
    if v_champion = v_club.name then
      insert into public.football_trophies (user_id, club_id, kind, season, label)
      values (v_uid, v_club.id, 'league', v_season.number,
              public.football_tier_league_name(v_season.tier) || ' — الموسم ' || v_season.number);
    end if;

    select outcome into v_outcome from public.football_seasons where id = v_season.id;
    v_next_tier := case when v_outcome = 'relegated' then 2
                        when v_outcome = 'promoted' then 1
                        else v_season.tier end;

    -- موسم جديد تلقائي في الدرجة الجديدة — أندية العالم ثابتة،
    -- وقوة نوادي الدرجة الجديدة هي اللي تتستخدم
    v_new_season_id := public.football_season_open(v_season.number + 1, v_next_tier);
  else
    update public.football_seasons set matchday = matchday + 1 where id = v_season.id;
  end if;

  return jsonb_build_object(
    'season_id', v_season.id,
    'matchday', v_season.matchday,
    'opponent', v_opp.club_name,
    'my_goals', v_my_goals, 'opp_goals', v_opp_goals,
    'result', case when v_my_goals > v_opp_goals then 'win'
                   when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    'team_rating', v_base, 'opp_rating', v_opp_rating,
    'events', v_events, 'coins', v_coins,
    'others', v_others,
    'season_done', v_done,
    'champion', v_champion,
    'user_rank', v_rank,
    'outcome', v_outcome,
    'next_tier', v_next_tier,
    'new_season_id', v_new_season_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- الصلاحيات: revoke من public + grant لـ authenticated (نفس نمط db/137–146)
-- ----------------------------------------------------------------------------
revoke all on function public.football_tier_league_name(int) from public;
revoke all on function public.football_season_open(int, int) from public;
revoke all on function public.football_season_join() from public;
revoke all on function public.football_season_status() from public;
revoke all on function public.football_season_play() from public;

grant execute on function public.football_tier_league_name(int) to authenticated;
grant execute on function public.football_season_open(int, int) to authenticated;
grant execute on function public.football_season_join() to authenticated;
grant execute on function public.football_season_status() to authenticated;
grant execute on function public.football_season_play() to authenticated;

COMMIT;
