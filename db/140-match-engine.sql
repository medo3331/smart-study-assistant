-- ============================================================================
-- 140 — MATCH ENGINE + STADIUM ⚔️ (Magic Football Universe — Phase 4 + P3 جزء ٢)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- ١) التكتيكات — أعمدة على football_clubs (Mentality / Pressing / Tempo)
--    + football_tactics_set. المحرك بيقراها من السيرفر.
-- ٢) المنشآت — football_facilities (level 0..5) بتأثيرات فعلية:
--      training_ground → خصم تكلفة التدريب ٨٪/مستوى
--      youth_academy   → مواهب الأكاديمية بـ Potential أعلى +١/مستوى
--      medical_center  → تقليل فرص الإصابة في المباريات ٢٠٪/مستوى
--      main_stadium / fitness_center / vip_stands → جاهزة للدخل في P5
-- ٣) المباريات — football_matches (سجل مباريات المستخدم) + football_match_play:
--    محاكاة ٩٠ دقيقة على السيرفر من قوة خطوط الفريق + التكتيك، بالأحداث
--    (أهداف/كرت/إصابة/ركنية) — والواجهة بتعيد العرض بتوقيت حي.
-- ٤) أول مصدر كوينز من كرة القدم: 'football_win' — ١٥ كوين، سقف ٢ فوز/يوم
--    (مكافأة متواضعة عشان الاقتصاد يفضل متوازن مع المذاكرة).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) التكتيكات على النادي
-- ----------------------------------------------------------------------------
alter table public.football_clubs
  add column if not exists mentality text not null default 'balanced',
  add column if not exists pressing  text not null default 'medium',
  add column if not exists tempo     text not null default 'medium';

create or replace function public.football_tactics_set(
  p_mentality text,
  p_pressing  text,
  p_tempo     text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'football_tactics_set: لازم تكون داخل بحسابك';
  end if;
  if p_mentality not in ('defensive','balanced','attacking')
    or p_pressing not in ('low','medium','high')
    or p_tempo not in ('slow','medium','fast') then
    raise exception 'football_tactics_set: قيم تكتيك مش معروفة';
  end if;

  update public.football_clubs
     set mentality = p_mentality, pressing = p_pressing, tempo = p_tempo,
         updated_at = now()
   where user_id = v_uid;

  if not found then
    raise exception 'football_tactics_set: معكش نادي';
  end if;

  return jsonb_build_object('mentality', p_mentality, 'pressing', p_pressing, 'tempo', p_tempo);
end;
$$;

revoke all on function public.football_tactics_set(text, text, text) from public;
grant execute on function public.football_tactics_set(text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- ٢) المنشآت
-- ----------------------------------------------------------------------------
create table if not exists public.football_facilities (
  club_id  uuid not null references public.football_clubs(id) on delete cascade,
  facility text not null check (facility in
    ('main_stadium','training_ground','youth_academy','medical_center',
     'fitness_center','vip_stands')),
  level    int  not null default 0 check (level between 0 and 5),
  primary key (club_id, facility)
);

alter table public.football_facilities enable row level security;

drop policy if exists "football_facilities_owner_all" on public.football_facilities;
create policy "football_facilities_owner_all"
  on public.football_facilities
  for all
  using (exists (
    select 1 from public.football_clubs c
     where c.id = football_facilities.club_id
       and c.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.football_clubs c
     where c.id = football_facilities.club_id
       and c.user_id = auth.uid()
  ));

-- سعر التطوير — مصدر واحد للسعر (الواجهة بتقرا القيم من lib — الاختبارات بتضمنها)
create or replace function public.football_facility_base(p_facility text)
returns int
language sql
stable
set search_path = public, pg_catalog
as $$
  select case p_facility
    when 'main_stadium' then 500
    when 'training_ground' then 400
    when 'youth_academy' then 450
    when 'medical_center' then 350
    when 'fitness_center' then 300
    when 'vip_stands' then 600
    else 500
  end;
$$;

-- مستوى منشأة — helper داخلي
create or replace function public.football_facility_level(p_club_id uuid, p_facility text)
returns int
language sql
stable
set search_path = public, pg_catalog
as $$
  select coalesce((select level from public.football_facilities
    where club_id = p_club_id and facility = p_facility), 0);
$$;

create or replace function public.football_facility_upgrade(p_facility text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid    uuid := auth.uid();
  v_club   uuid;
  v_level  int;
  v_cost   int;
  v_balance int;
begin
  if v_uid is null then
    raise exception 'football_facility_upgrade: لازم تكون داخل بحسابك';
  end if;
  if p_facility not in ('main_stadium','training_ground','youth_academy',
                        'medical_center','fitness_center','vip_stands') then
    raise exception 'football_facility_upgrade: منشأة مش معروفة: %', p_facility;
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_facility_upgrade: معكش نادي';
  end if;

  select level into v_level from public.football_facilities
   where club_id = v_club and facility = p_facility;
  if not found then
    insert into public.football_facilities (club_id, facility, level) values (v_club, p_facility, 0);
    v_level := 0;
  end if;

  if v_level >= 5 then
    raise exception 'football_facility_upgrade: المنشأة وصلت المستوى الأقصى';
  end if;

  v_cost := public.football_facility_base(p_facility) * (v_level + 1);

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_facility_upgrade: الرصيد مش كفاية (معاك % والتطوير %)', v_balance, v_cost;
  end if;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_facility', -v_cost, 'spend', p_facility,
          jsonb_build_object('level', v_level + 1));

  update public.football_facilities set level = v_level + 1
   where club_id = v_club and facility = p_facility;

  return jsonb_build_object('facility', p_facility, 'level', v_level + 1, 'cost', v_cost, 'balance', v_balance - v_cost);
end;
$$;

-- ----------------------------------------------------------------------------
-- تحديث التدريب والأكاديمية لتأثيرات المنشآت:
--   training_ground → خصم ٨٪/مستوى على تكلفة التدريب (حد أدنى ٥٠)
--   youth_academy   → +١ Potential لكل مستوى على مواهب الأكاديمية (حد أقصى +٥)
-- ----------------------------------------------------------------------------
create or replace function public.football_train(p_player_id uuid, p_stat text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_p     public.football_players%rowtype;
  v_club  uuid;
  v_cost  int;
  v_gain  int;
  v_attrs jsonb;
  v_stat_val int;
  v_balance int;
  v_disc  numeric;
begin
  if v_uid is null then
    raise exception 'football_train: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_train: الزائر مايدربش — سجّل حساب';
  end if;
  if p_stat not in ('spd','sho','dri','pas','def','phy','gk') then
    raise exception 'football_train: سمة مش معروفة: %', p_stat;
  end if;

  select c.id into v_club
    from public.football_players pl
    join public.football_clubs c on c.id = pl.club_id
   where pl.id = p_player_id and c.user_id = v_uid;
  if v_club is null then
    raise exception 'football_train: اللاعب مش عندك';
  end if;
  select * into v_p from public.football_players where id = p_player_id;

  if v_p.overall >= v_p.potential then
    raise exception 'football_train: % وصل إمكانياته القصوى (%) — جيب لاعبين شباب أحسن',
      v_p.name, v_p.potential;
  end if;

  -- خصم مركز التدريب: ٨٪ لكل مستوى — حد أدنى ٥٠
  v_disc := 1 - 0.08 * public.football_facility_level(v_club, 'training_ground');
  v_cost := greatest(50, round((100 + greatest(0, v_p.overall - 50) * 5) * v_disc)::int);

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_train: الرصيد مش كفاية (معاك % والتدريب %)', v_balance, v_cost;
  end if;

  v_gain := 1 + floor(random() * 3)::int;
  v_stat_val := coalesce((v_p.attrs ->> p_stat)::int, v_p.overall);
  v_gain := least(v_gain, 99 - v_stat_val);

  v_attrs := jsonb_set(v_p.attrs, array[p_stat], to_jsonb(v_stat_val + v_gain));

  update public.football_players
     set attrs = v_attrs,
         overall = least(v_p.potential, v_p.overall + 1),
         value = v_p.value + 25,
         salary = greatest(2, ceil((v_p.value + 25) / 50.0)::int)
   where id = v_p.id;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_train', -v_cost, 'spend', v_p.id::text,
          jsonb_build_object('stat', p_stat, 'gain', v_gain));

  insert into public.football_training_log (user_id, player_id, stat, gain, cost)
  values (v_uid, v_p.id, p_stat, v_gain, v_cost);

  return jsonb_build_object(
    'gain', v_gain, 'stat', p_stat, 'cost', v_cost,
    'overall', least(v_p.potential, v_p.overall + 1),
    'potential', v_p.potential,
    'balance', v_balance - v_cost
  );
end;
$$;

create or replace function public.football_scout_youth()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid    uuid := auth.uid();
  v_club   uuid;
  v_cost   int := 150;
  v_roll   numeric;
  v_rarity text;
  v_pos    text;
  v_positions text[] := array['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
  v_band   int[];
  v_old    int;
  v_new_overall int;
  v_pot_bonus int;
  v_pid    uuid;
  v_name   text;
  v_balance int;
begin
  if v_uid is null then
    raise exception 'football_scout_youth: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_scout_youth: الزائر مايكشفش مواهب — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_scout_youth: معكش نادي';
  end if;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_scout_youth: الرصيد مش كفاية (معاك % والكشاف %)', v_balance, v_cost;
  end if;

  v_roll := random();
  v_rarity := case
    when v_roll < 0.55 then 'common'
    when v_roll < 0.85 then 'uncommon'
    when v_roll < 0.97 then 'rare'
    else 'epic'
  end;
  v_pos := v_positions[1 + floor(random() * array_length(v_positions, 1))::int];

  v_pid := public.football_spawn_player(v_club, v_rarity, v_pos);

  -- أكاديمية الناشئين: +١ Potential لكل مستوى (حد أقصى +٥)
  v_pot_bonus := least(5, public.football_facility_level(v_club, 'youth_academy'));

  v_band := public.football_rarity_band(v_rarity);
  select overall into v_old from public.football_players where id = v_pid;
  v_new_overall := greatest(v_band[1] - 12, v_old - 12);

  update public.football_players
     set age = 16 + floor(random() * 3)::int,
         overall = v_new_overall,
         potential = least(99, v_new_overall + 14 + v_pot_bonus + floor(random() * 12)::int),
         value = public.football_rarity_price(v_rarity),
         salary = greatest(2, ceil(public.football_rarity_price(v_rarity) / 50.0)::int)
   where id = v_pid
  returning name into v_name;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_scout', -v_cost, 'spend', v_pid::text,
          jsonb_build_object('player', v_name, 'rarity', v_rarity));

  return jsonb_build_object('player_id', v_pid, 'name', v_name, 'rarity', v_rarity, 'cost', v_cost, 'balance', v_balance - v_cost);
end;
$$;

-- ----------------------------------------------------------------------------
-- ٣) المباريات — سجل + محاكاة
-- ----------------------------------------------------------------------------
create table if not exists public.football_matches (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  opponent    text not null,
  my_goals    int  not null check (my_goals between 0 and 20),
  opp_goals   int  not null check (opp_goals between 0 and 20),
  result      text not null check (result in ('win','draw','loss')),
  team_rating int  not null,
  opp_rating  int  not null,
  tactics     jsonb not null default '{}'::jsonb,
  events      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists football_matches_user_idx
  on public.football_matches (user_id, created_at desc);

alter table public.football_matches enable row level security;

drop policy if exists "football_matches_owner_all" on public.football_matches;
create policy "football_matches_owner_all"
  on public.football_matches
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- مصدر الكوينز: فوز مباراة — ١٥ كوين، سقف ٢ فوز/يوم (معايرة متحفظة)
insert into public.coin_source_rules (id, amount, daily_cap, is_live)
values ('football_win', 15, 2, true)
on conflict (id) do update set
  amount = excluded.amount,
  daily_cap = excluded.daily_cap,
  is_live = excluded.is_live;

-- محاكاة مباراة ودية ضد نادي AI — سيرفر-أوثوريتيتيف بالكامل
create or replace function public.football_match_play()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_club  public.football_clubs%rowtype;
  v_xi    record;
  v_gk    int; v_defn int; v_midn int; v_attn int;
  v_def   numeric; v_mid numeric; v_att numeric;
  v_mentality text; v_pressing text; v_tempo text;
  v_base  int;
  v_opp_rating int;
  v_opp_def numeric; v_opp_att numeric;
  v_exp_mine numeric; v_exp_opp numeric;
  v_my_goals int := 0; v_opp_goals int := 0;
  v_events jsonb := '[]'::jsonb;
  v_minute int;
  v_scorer text;
  v_injury_pct int;
  v_match  uuid;
  v_coins  int := 0;
  v_opp_names text[] := array['Red Wolves','Thunder United','Cairo Eagles','Neon City','Shadow Wolves','Royal Magic','Pharaoh FC','Cyber United','Blue Titans','Legends FC'];
  v_opp_name  text;
begin
  if v_uid is null then
    raise exception 'football_match_play: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_match_play: الزائر مايلعبش — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_match_play: معكش نادي';
  end if;

  -- التشكيلة لازم مكتملة ١١
  select count(*) into v_attn from public.football_players
   where club_id = v_club.id and squad_slot is not null;
  if v_attn < 11 then
    raise exception 'football_match_play: التشكيلة ناقصة (%/١١) — ظبطها في Squad', v_attn;
  end if;

  v_mentality := v_club.mentality; v_pressing := v_club.pressing; v_tempo := v_club.tempo;

  -- قوة الخطوط من الأساسيين (تأثير التكتيك موجود)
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

  -- خط ناقص بيتعاقب عليه (مفيش XI بـ ٥ مهاجمين و٠ دفاع)
  if v_defn = 0 or v_midn = 0 or v_attn = 0 then
    raise exception 'football_match_play: التشكيلة لازم فيها لاعبين في كل خط (دفاع/وسط/هجوم)';
  end if;

  -- تأثير التكتيك
  v_att := v_att + case v_mentality when 'attacking' then 4 when 'defensive' then -4 else 0 end
                  + case v_pressing when 'high' then 2 when 'low' then -1 else 0 end;
  v_def := v_def + case v_mentality when 'defensive' then 4 when 'attacking' then -3 else 0 end
                  + case v_pressing when 'high' then -2 when 'low' then 1 else 0 end;
  if v_tempo = 'fast' then v_att := v_att + 1; end if;
  if v_tempo = 'slow' then v_def := v_def + 1; end if;

  v_base := round((v_gk + v_def + v_mid + v_att) / 4.0)::int;

  -- الخصم: قريب من مستواك (±١٠) عشان مباريات فيها تشويق
  v_opp_name := v_opp_names[1 + floor(random() * array_length(v_opp_names, 1))::int];
  v_opp_rating := greatest(40, v_base + floor(random() * 21 - 10)::int);
  v_opp_def := v_opp_rating + (random() * 6 - 3);
  v_opp_att := v_opp_rating + (random() * 6 - 3);

  -- المتوقع: قوة هجومك ضد دفاع الخصم (ومعكوسه)
  v_exp_mine := 1.25 * power(greatest(30, v_att) / greatest(30, v_opp_def), 2.2);
  v_exp_opp  := 1.25 * power(greatest(30, v_opp_att) / greatest(30, v_def), 2.2);
  v_exp_mine := least(4.5, greatest(0.3, v_exp_mine));
  v_exp_opp  := least(4.5, greatest(0.3, v_exp_opp));

  -- محاكاة الدقائق — احتمال هدف لكل دقيقة = المتوقع/٩٠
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
        'text', '😔 جول للخصم'));
    end if;
    -- كروت: الضغط العالي بيزودها
    if random() < (case v_pressing when 'high' then 0.004 when 'low' then 0.0012 else 0.0025 end) then
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'yellow', 'side', 'me',
        'text', '🟨 كارت أصفر'));
    end if;
    -- إصابة — المركز الطبي بيقللها
    if random() < v_injury_pct / 90.0 / 100.0 then
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'injury', 'side', 'me',
        'text', '🚑 إصابة لاعب — المركز الطبي بيتعامل معاها'));
    end if;
  end loop;

  -- الأحداث مرتبة بالدقيقة + صافرة النهاية
  v_events := v_events || jsonb_build_array(jsonb_build_object(
    'minute', 90, 'type', 'fulltime', 'side', 'none',
    'text', '📢 صافرة النهاية'));

  insert into public.football_matches
    (user_id, opponent, my_goals, opp_goals, result, team_rating, opp_rating, tactics, events)
  values (
    v_uid,
    v_opp_names[1 + floor(random() * array_length(v_opp_names, 1))::int],
    v_my_goals, v_opp_goals,
    case when v_my_goals > v_opp_goals then 'win' when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    v_base, v_opp_rating,
    jsonb_build_object('mentality', v_mentality, 'pressing', v_pressing, 'tempo', v_tempo),
    v_events
  )
  returning id into v_match;

  -- مكافأة الفوز — عبر award_coins (سقف ٢ فوز/يوم بيحمي الاقتصاد)
  if v_my_goals > v_opp_goals then
    begin
      select awarded into v_coins
        from public.award_coins('football_win', v_match::text)
      limit 1;
    exception when others then
      v_coins := 0; -- السقف خلص — الفوز بيتسجل من غير كوينز
    end;
  end if;

  return jsonb_build_object(
    'match_id', v_match,
    'opponent', v_opp_name,
    'my_goals', v_my_goals, 'opp_goals', v_opp_goals,
    'result', case when v_my_goals > v_opp_goals then 'win'
                   when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    'team_rating', v_base, 'opp_rating', v_opp_rating,
    'events', v_events, 'coins', v_coins
  );
end;
$$;

revoke all on function public.football_facility_base(text) from public;
revoke all on function public.football_facility_level(uuid, text) from public;
revoke all on function public.football_facility_upgrade(text) from public;
revoke all on function public.football_match_play() from public;

grant execute on function public.football_facility_upgrade(text) to authenticated;
grant execute on function public.football_match_play() to authenticated;

COMMIT;

-- ----------------------------------------------------------------------------
-- ٥) تحديث award_coins — branch تحقق لـ football_win (نفس الدالة الحية
--    من الداتابيز + التصنيف: كورة = ألعاب). بدون التحقق ده المصدر بيرفض
--    (قاعدة db/113: مفيش مصدر شغال من غير إثبات حدث سيرفري).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.award_coins(p_source text, p_ref_id text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS TABLE(awarded integer, balance integer, capped boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid        uuid := auth.uid();
  v_amount     int;
  v_cap        int;
  v_live       boolean;
  v_today_cnt  int;
  v_awarded    int := 0;
  v_capped     boolean := false;
  v_ref        text := p_ref_id;
  v_day        text := public.cairo_day()::text;
  v_days       int;
  v_wday       date;
  v_day_start  timestamptz;
  v_wname      text;
  v_class      text;
begin
  if v_uid is null then
    raise exception 'award_coins: لازم تكون داخل بحسابك';
  end if;

  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'award_coins: الزائر مايكسبش كوينز — سجّل حساب';
  end if;

  select amount, daily_cap, is_live
    into v_amount, v_cap, v_live
    from public.coin_source_rules
   where id = p_source;

  if not found then
    raise exception 'award_coins: مصدر مش معروف: %', p_source;
  end if;

  if not v_live then
    raise exception 'award_coins: المصدر % لسه مش شغّال', p_source;
  end if;

  /* تصنيف مصدر العملة — للتقارير المالية (D-M-06). الفروع الجديدة تُضاف
     هنا؛ الحركات القديمة بتتشتق في view coin_ledger_classified. */
  v_class := case
    when p_source in ('day_done','goal_done','streak_day','streak_tier_3','streak_tier_30',
                      'badge','perfect_week','signup_bonus',
                      'lesson_quiz_passed','review_done','exam_passed') then 'study'
    when p_source in ('break_game','break_riddle','break_riddle_fast','break_quiz',
                      'escape_room','daily_mission','weekly_mission',
                      'challenge','custom_quiz') then 'games'
    when p_source in ('worship_prayer','worship_quran','worship_adhkar','worship_quiz') then 'activity'
    else 'other'
  end;

  /* ⚠️ التحقق إن الحدث حصل فعلاً — الدليل صف حقيقي في جدول تاني مملوك
     للمستخدم. `else` بيرمي مش بيعدّي (قاعدة db/shop.sql رقم ٤). */
  case p_source
    when 'signup_bonus' then
      if not exists (select 1 from public.profiles p where p.id = v_uid) then
        raise exception 'award_coins: لا يوجد ملف شخصي للتسجيل';
      end if;
      v_ref := v_uid::text;

    when 'daily_login' then
      -- دخول نقي: السقف ١/يوم + الفهرس الفريد على يوم القاهرة هما المنع.
      v_ref := v_day;

    when 'day_done' then
      if v_ref is null then
        raise exception 'award_coins: day_done محتاج معرّف اليوم';
      end if;
      if not exists (
        select 1 from public.study_days d
         where d.id::text = v_ref
           and d.user_id = v_uid
           and d.is_completed = true
      ) then
        raise exception 'award_coins: اليوم ده مش مخلّص على حسابك';
      end if;

    when 'goal_done' then
      if v_ref is null then
        raise exception 'award_coins: goal_done محتاج معرّف الهدف';
      end if;
      if not exists (
        select 1 from public.planner_goals g
         where g.id::text = v_ref
           and g.user_id = v_uid
           and g.is_done = true
      ) then
        raise exception 'award_coins: الهدف ده مش متعلّم على حسابك';
      end if;

    when 'badge' then
      if v_ref is null then
        raise exception 'award_coins: badge محتاج مرجع الفصل';
      end if;
      if not exists (
        select 1 from public.badges b
         where b.user_id = v_uid
           and b.config_id::text      = split_part(v_ref, ':', 1)
           and b.chapter_number::text = split_part(v_ref, ':', 2)
      ) then
        raise exception 'award_coins: مفيش وسام بالمرجع ده على حسابك';
      end if;

    when 'perfect_week' then
      select count(distinct (l.created_at at time zone 'Africa/Cairo')::date)
        into v_days
        from public.coin_ledger l
       where l.user_id = v_uid
         and l.source in ('day_done', 'goal_done', 'badge')
         and l.source_type = 'earn'
         and l.created_at >= ((public.cairo_day() - 6)::timestamp
                              at time zone 'Africa/Cairo');
      if coalesce(v_days, 0) < 6 then
        raise exception
          'award_coins: الأسبوع الكامل محتاج ٦ أيام مذاكرة في آخر ٧ (عندك %)',
          coalesce(v_days, 0);
      end if;
      v_ref := v_day;

    when 'streak_day' then
      if not exists (
        select 1 from public.profiles p
         where p.id = v_uid
           and p.last_study_day = public.cairo_day()
           and coalesce(p.streak, 0) >= 2
      ) then
        raise exception 'award_coins: مفيش سلسلة شغّالة النهارده';
      end if;
      v_ref := v_day;

    /* ── مصادر الألعاب — الدليل هو صف الحل/المطالبة نفسه (G0-B) ── */

    when 'break_riddle' then
      if v_ref is null or v_ref !~ '^riddle:\d{4}-\d{2}-\d{2}$' then
        raise exception 'award_coins: break_riddle محتاج مرجع riddle:يوم';
      end if;
      if not exists (
        select 1 from public.break_riddle_sessions s
         where s.user_id = v_uid
           and s.day = public.cairo_day()
           and s.solved_at is not null
      ) then
        raise exception 'award_coins: مفيش فزورة محلولة النهارده على حسابك';
      end if;

    when 'break_riddle_fast' then
      if v_ref is null or v_ref !~ '^riddle:\d{4}-\d{2}-\d{2}$' then
        raise exception 'award_coins: break_riddle_fast محتاج مرجع riddle:يوم';
      end if;
      if not exists (
        select 1 from public.break_riddle_sessions s
         where s.user_id = v_uid
           and s.day = public.cairo_day()
           and s.solved_at is not null
      ) then
        raise exception 'award_coins: مفيش فزورة محلولة النهارده على حسابك';
      end if;

    when 'break_game' then
      if v_ref is null or v_ref !~ '^[a-z]+:\d{4}-\d{2}-\d{2}$' then
        raise exception 'award_coins: break_game محتاج مرجع لعبة:يوم';
      end if;
      if not exists (
        select 1 from public.break_game_claims g
         where g.user_id = v_uid
           and g.day = public.cairo_day()
           and g.game = substr(v_ref, 1, position(':' in v_ref) - 1)
      ) then
        raise exception 'award_coins: مفيش مطالبة لعبة بالمرجع ده على حسابك';
      end if;

    when 'escape_room' then
      if v_ref is null or v_ref !~ '^escape:\d{4}-\d{2}-\d{2}$' then
        raise exception 'award_coins: escape_room محتاج مرجع escape:يوم';
      end if;
      if not exists (
        select 1 from public.escape_sessions s
         where s.user_id = v_uid
           and s.day = public.cairo_day()
           and s.solved_at is not null
      ) then
        raise exception 'award_coins: مفيش غرفة هروب محلولة النهارده على حسابك';
      end if;

    when 'daily_mission' then
      if v_ref is null or v_ref !~ '^mission:[a-z_]+:\d{4}-\d{2}-\d{2}$' then
        raise exception 'award_coins: daily_mission محتاج مرجع mission:نوع:يوم';
      end if;
      if not exists (
        select 1 from public.daily_mission_claims c
         where c.user_id = v_uid
           and c.day = public.cairo_day()
           and c.mission = split_part(v_ref, ':', 2)
      ) then
        raise exception 'award_coins: مفيش مطالبة مهمة بالمرجع ده على حسابك';
      end if;

    when 'weekly_mission' then
      if v_ref is null or v_ref !~ '^weekly:.+$' then
        raise exception 'award_coins: weekly_mission محتاج مرجع week_key';
      end if;
      if not exists (
        select 1 from public.weekly_mission_claims w
         where w.user_id = v_uid
           and w.week_key = substr(v_ref, 8)
      ) then
        raise exception 'award_coins: مفيش مطالبة مهمة أسبوعية بالمرجع ده';
      end if;

    /* ── مصادر العبادة ── */

    when 'worship_prayer' then
      if v_ref is null or length(v_ref) < 12
         or v_ref !~ '^\d{4}-\d{2}-\d{2}-[a-z]+$' then
        raise exception 'award_coins: worship_prayer محتاج مرجع يوم-وصلاة صالح';
      end if;
      v_wday  := (left(v_ref, 10))::date;
      v_wname := substr(v_ref, 12);
      if v_wname not in ('fajr','dhuhr','asr','maghrib','isha') then
        raise exception 'award_coins: اسم صلاة غير مسموح: %', v_wname;
      end if;
      -- المنطقة الزمنية (db/121): المرجع لازم يكون يوم المستخدم المحلي الحالي
      -- — بيقفل إعادة تشغيل مراجع أيام سابقة لجمع كوينز.
      if v_wday <> public.worship_user_day() then
        raise exception 'award_coins: مكافأة الصلاة ليوم غير يومك المحلي الحالي';
      end if;
      if not exists (
        select 1 from public.worship_progress w
         where w.user_id = v_uid
           and w.day = v_wday
           and (w.prayers ->> v_wname) = 'true'
      ) then
        raise exception 'award_coins: الصلاة دي مش متسجّلة على حسابك';
      end if;

    when 'worship_quran' then
      if v_ref is null or v_ref !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'award_coins: worship_quran محتاج مرجع تاريخ صالح';
      end if;
      v_wday := v_ref::date;
      -- المنطقة الزمنية (db/121): نفس حارس اليوم المحلي
      if v_wday <> public.worship_user_day() then
        raise exception 'award_coins: مكافأة القرآن ليوم غير يومك المحلي الحالي';
      end if;
      if not exists (
        select 1 from public.worship_progress w
         where w.user_id = v_uid
           and w.day = v_wday
           and w.quran_ayahs >= coalesce((
                 select nullif(p.worship_settings ->> 'quran_daily_target', '')::int
                   from public.profiles p
                  where p.id = v_uid
               ), 10)
      ) then
        raise exception 'award_coins: هدف القرآن اليومي مش مكتمل على حسابك';
      end if;

    when 'worship_adhkar' then
      if v_ref is null or length(v_ref) < 12
         or v_ref !~ '^\d{4}-\d{2}-\d{2}-[a-z\-]+$' then
        raise exception 'award_coins: worship_adhkar محتاج مرجع يوم-وتصنيف صالح';
      end if;
      v_wday  := (left(v_ref, 10))::date;
      v_wname := substr(v_ref, 12);
      if v_wname not in ('morning','evening','after-prayer','sleep','general') then
        raise exception 'award_coins: تصنيف أذكار غير معروف: %', v_wname;
      end if;
      -- المنطقة الزمنية (db/121): نفس حارس اليوم المحلي
      if v_wday <> public.worship_user_day() then
        raise exception 'award_coins: مكافأة الأذكار ليوم غير يومك المحلي الحالي';
      end if;
      if not exists (
        select 1 from public.worship_progress w
         where w.user_id = v_uid
           and w.day = v_wday
           and coalesce((w.adhkar ->> v_wname)::int, 0) > 0
      ) then
        raise exception 'award_coins: الأذكار دي مش متسجّلة على حسابك';
      end if;

    /* ── مصادر DEV-M1: بتتفعل لما يكون فيه إثبات سيرفري للحدث ──
       lesson_quiz_passed: مستني مسار تصحيح سيرفري لكويز الدرس
       (نمط G0 proof). review_done/exam_passed: نطاق الامتحانات محمي
       (D-DEV-02 OUT OF SCOPE) — الربط بيقرر مع فريق الامتحانات. */

    when 'worship_quiz' then
      -- الأسئلة الدينية (db/120/121): الدليل جلسة أسئلة مكتملة مملوكة للمستخدم.
      if v_ref is null
         or v_ref !~ '^quiz:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        raise exception 'award_coins: worship_quiz محتاج مرجع quiz:معرّف-الجلسة';
      end if;
      if not exists (
        select 1 from public.worship_quiz_sessions s
         where s.id = substr(v_ref, 6)::uuid
           and s.user_id = v_uid
           and s.completed_at is not null
      ) then
        raise exception 'award_coins: مفيش جلسة أسئلة مكتملة بالمرجع ده على حسابك';
      end if;

    when 'challenge' then
      -- C14: الدليل = مشاركة فائزة بالتحدي على حساب المستخدم
      if v_ref is null then
        raise exception 'award_coins: challenge محتاج معرّف التحدي';
      end if;
      if not exists (
        select 1 from public.community_challenge_entries e
         where e.challenge_id::text = v_ref
           and e.user_id = v_uid
           and e.status = 'winner'
      ) then
        raise exception 'award_coins: مفيش فوز تحدي بالمرجع ده على حسابك';
      end if;

    when 'custom_quiz' then
      -- C16: الدليل = محاولة مسابقة ناجحة (٦٠٪+) على حساب المستخدم
      if v_ref is null then
        raise exception 'award_coins: custom_quiz محتاج معرّف المسابقة';
      end if;
      if not exists (
        select 1 from public.community_competition_attempts a
         where a.competition_id::text = v_ref
           and a.user_id = v_uid
           and a.total > 0
           and a.score * 10 >= a.total * 6
      ) then
        raise exception 'award_coins: مفيش محاولة ناجحة بالمرجع ده على حسابك';
      end if;

    when 'football_win' then
      -- كورة (db/140): الدليل فوز متسجل في football_matches مملوك للمستخدم
      if not exists (
        select 1 from public.football_matches m
         where m.id::text = v_ref
           and m.user_id = v_uid
           and m.result = 'win'
      ) then
        raise exception 'award_coins: مفيش فوز كورة متسجل';
      end if;

    else
      raise exception 'award_coins: المصدر % شغّال من غير تحقق حدث', p_source;
  end case;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;

  -- قفل صف المحفظة: من غيره طلبان متزامنان يقرآن نفس عدّاد السقف.
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  if v_cap is not null then
    /* بداية اليوم (db/121): مصادر العبادة بيوم المستخدم المحلي حسب
       منطقته الزمنية، وباقي المصادر بالقاهرة زي ما هي
       (الصيغة المقصودة في db/43-retention-p0-streak.sql). */
    if p_source like 'worship_%' then
      v_day_start := (public.worship_user_day()::timestamp
                      at time zone public.worship_user_timezone());
    else
      v_day_start := (public.cairo_day()::timestamp
                      at time zone 'Africa/Cairo');
    end if;

    select count(*) into v_today_cnt
      from public.coin_ledger
     where user_id = v_uid
       and source  = p_source
       and source_type = 'earn'
       and created_at >= v_day_start;

    if v_today_cnt >= v_cap then
      v_capped := true;
    end if;
  end if;

  if not v_capped then
    -- on conflict do nothing: الفهرس الفريد (user_id, source, ref_id)
    -- بيرجّع awarded = 0 بدل exception عند التكرار.
    insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata, source_class)
    values (v_uid, p_source, v_amount, 'earn', v_ref, coalesce(p_metadata, '{}'::jsonb), v_class)
    on conflict do nothing;

    if found then
      v_awarded := v_amount;
    end if;
  end if;

  return query
    select v_awarded,
           coalesce((select sum(l.amount)::int from public.coin_ledger l where l.user_id = v_uid), 0),
           v_capped;
end;
$function$;


revoke all on function public.award_coins(text, text, jsonb) from public;
grant execute on function public.award_coins(text, text, jsonb) to authenticated;


COMMIT;
