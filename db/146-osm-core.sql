-- ----------------------------------------------------------------------------
-- 146 — OSM Magicly Edition (core مشترك): حالة اللاعبين + XP المدير.
--   - football_players: fatigue (لياقة 0-100، بترجع ١٢/يوم)، morale (معنويات)،
--     form (فورمة) — بتتحدث بعد كل ماتش وبتأثر على قوة الفريق الفعلية (٩٢-١٠٠٪).
--   - football_clubs: manager_xp — خبرة المدير الكروية (فوز ٦، تعادل ٣، خسارة ١).
--   - التدريب: لاعب مرهق (<٤٠) مكسبه بيتقيد لـ١، والتدريب بياخد ٣ من طاقته.
-- ملاحظة: تعريفات الدوال المعدلة هنا مشتقة من pg_get_functiondef للنسخ الحية
-- (نفس أسلوب db/141) — مش نسخ من ملفات db/ القديمة.
-- ----------------------------------------------------------------------------
BEGIN;

alter table public.football_players add column if not exists fatigue int not null default 100;
alter table public.football_players add column if not exists morale  int not null default 70;
alter table public.football_players add column if not exists form    int not null default 50;
alter table public.football_clubs add column if not exists manager_xp int not null default 0;
alter table public.football_clubs add column if not exists state_at timestamptz not null default now();

-- استرجاع اللياقة: ١٢ نقطة/يوم من آخر تحديث (لحد ١٠٠)
create or replace function public.football_state_refresh(p_club uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_days numeric;
begin
  update public.football_clubs
     set state_at = now()
   where id = p_club
     and now() - state_at > interval '6 hours'
  returning extract(epoch from (now() - state_at)) / 86400.0 into v_days;

  if v_days is not null then
    update public.football_players
       set fatigue = least(100, coalesce(fatigue, 100) + round(v_days * 12)::int)
     where club_id = p_club;
  end if;
end;
$$;

-- معامل حالة الفريق: ٩٢٪ (مرهق وسيئ المعنويات) ← ١٠٠٪ (جاهز)
create or replace function public.football_condition_adjust(p_club uuid, p_base numeric)
returns numeric
language sql
stable
set search_path = public, pg_catalog
as $$
  select round(p_base * (
    0.92
    + 0.05 * coalesce((select avg(fatigue) from public.football_players
                        where club_id = p_club and squad_slot is not null), 100) / 100.0
    + 0.03 * coalesce((select avg(morale)  from public.football_players
                        where club_id = p_club and squad_slot is not null), 70) / 100.0
  ));
$$;

-- تحديث الحالة بعد الماتش: إرهاق + معنويات + فورمة + XP المدير
create or replace function public.football_state_after_match(p_club uuid, p_result text, p_gf int, p_ga int)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  -- الأساسيون: إرهاق ١٠-١٤، معنويات حسب النتيجة، فورمة من الأداء (٦٠ أساس)
  update public.football_players
     set fatigue = greatest(15, coalesce(fatigue, 100) - (10 + floor(random() * 5)::int)),
         morale  = least(100, greatest(10, coalesce(morale, 70)
                     + (case p_result when 'win' then 5 when 'draw' then 0 else -4 end)
                     + (case when p_gf >= 3 then 2 when p_gf = 0 then -2 else 0 end))),
         form    = least(100, greatest(10, round(coalesce(form, 50) * 0.6
                     + (60 + (p_gf - p_ga) * 15) * 0.4)::int))
   where club_id = p_club and squad_slot is not null;

  -- الاحتياط: استشفاء خفيف ومعنويات أهدأ
  update public.football_players
     set fatigue = least(100, coalesce(fatigue, 100) + 4),
         morale  = least(100, greatest(10, coalesce(morale, 70)
                     + (case p_result when 'win' then 2 when 'draw' then 0 else -1 end)))
   where club_id = p_club and squad_slot is null;

  -- XP المدير: فوز ٦، تعادل ٣، خسارة ١
  update public.football_clubs
     set manager_xp = manager_xp + (case p_result when 'win' then 6 when 'draw' then 3 else 1 end)
   where id = p_club;
end;
$$;

revoke all on function public.football_state_refresh(uuid) from public;
revoke all on function public.football_condition_adjust(uuid, numeric) from public;
revoke all on function public.football_state_after_match(uuid, text, int, int) from public;
grant execute on function public.football_state_refresh(uuid) to authenticated;
grant execute on function public.football_condition_adjust(uuid, numeric) to authenticated;
grant execute on function public.football_state_after_match(uuid, text, int, int) to authenticated;


-- =================.match_play (مع حالة اللاعبين) =================
CREATE OR REPLACE FUNCTION public.football_match_play()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  -- OSM-core (db/146): استرجاع اللياقة حسب الأيام الفايضة قبل الماتش
  perform public.football_state_refresh(v_club.id);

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

  -- حالة الفريق بتأثر: لياقة/معنويات الأساسيين (٩٢٪–١٠٠٪ من القوة)
  v_base := round((v_gk + v_def + v_mid + v_att) / 4.0)::int;
  -- حالة الفريق بتأثر: لياقة/معنويات الأساسيين (٩٢٪–١٠٠٪ من القوة)
  v_base := public.football_condition_adjust(v_club.id, v_base)::int;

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

  -- OSM-core: تحديث حالة اللاعبين بعد الماتش + XP المدير
  perform public.football_state_after_match(v_club.id,
    case when v_my_goals > v_opp_goals then 'win' when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    v_my_goals, v_opp_goals);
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
$function$
;

-- =================.league_play =================
CREATE OR REPLACE FUNCTION public.football_league_play()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  perform public.football_state_refresh(v_club.id);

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
  v_base := public.football_condition_adjust(v_club.id, v_base)::int;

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

  perform public.football_state_after_match(v_club.id,
    case when v_my_goals > v_opp_goals then 'win' when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    v_my_goals, v_opp_goals);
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
$function$
;

-- =================.cup_play =================
CREATE OR REPLACE FUNCTION public.football_cup_play()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid        uuid := auth.uid();
  v_club       public.football_clubs%rowtype;
  v_cup        public.football_cups%rowtype;
  v_entry      public.football_cup_entries%rowtype;
  v_opp_entry  public.football_cup_entries%rowtype;
  v_m          public.football_cup_matches%rowtype;
  v_am         record;
  v_i_am_home  boolean;
  v_opp_slot   int;
  v_opp_name   text;
  v_me         jsonb;
  v_me_base    numeric;
  v_me_att     numeric;
  v_me_def     numeric;
  v_opp_base   numeric;
  v_opp_att    numeric;
  v_opp_def    numeric;
  v_exp_mine   numeric;
  v_exp_opp    numeric;
  v_my_goals   int := 0;
  v_opp_goals  int := 0;
  v_events     jsonb := '[]'::jsonb;
  v_minute     int;
  v_scorer     text;
  v_i_win      boolean := false;
  v_pens       boolean := false;
  v_pens_win   boolean := false;
  v_coins      int := 0;
  v_hg         int;
  v_ag         int;
  v_winner_slot int;
  v_loser_slot  int;
  v_resolved    boolean;
  v_h_rating    numeric;
  v_a_rating    numeric;
  v_exp_h       numeric;
  v_exp_a       numeric;
  v_hg2         int;
  v_ag2         int;
begin
  if v_uid is null then
    raise exception 'football_cup_play: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_cup_play: الزائر مايلعبش — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_cup_play: معكش نادي';
  end if;
  perform public.football_state_refresh(v_club.id);

  -- البطولة الجارية اللي ناديك داخلها (الأقدم الأول)
  select * into v_cup from public.football_cups cu
   where cu.status = 'running'
     and exists (select 1 from public.football_cup_entries e
                  where e.cup_id = cu.id and e.club_id = v_club.id)
   order by cu.created_at asc limit 1;
  if not found then
    raise exception 'football_cup_play: مفيش بطولة شغّالة لناديك';
  end if;

  select * into v_entry from public.football_cup_entries
   where cup_id = v_cup.id and club_id = v_club.id;

  -- أقدم مباراة غير ملعوفة فيها slot ناديك
  select * into v_m from public.football_cup_matches m
   where m.cup_id = v_cup.id and not m.played
     and (m.home_slot = v_entry.slot or m.away_slot = v_entry.slot)
   order by m.round asc, m.created_at asc, m.id limit 1;
  if not found then
    raise exception 'football_cup_play: مفيش مباراة متاحة لناديك دلوقتي';
  end if;

  -- 🛡️ الحارس: الطرفين لازم يكونوا محسومين — يعني الدور اللي فات اتلعب كله
  if v_m.home_slot is null or v_m.away_slot is null then
    raise exception 'football_cup_play: الدور اللي فات لسه محسومش — استنى باقي مباريات الدور';
  end if;

  v_i_am_home := (v_m.home_slot = v_entry.slot);
  v_opp_slot  := case when v_i_am_home then v_m.away_slot else v_m.home_slot end;

  select * into v_opp_entry from public.football_cup_entries
   where cup_id = v_cup.id and slot = v_opp_slot;

  v_opp_name := coalesce(v_opp_entry.ai_name,
    (select c.name from public.football_clubs c where c.id = v_opp_entry.club_id), 'الخصم');

  v_me := public.football_cup_club_strength(v_club.id);
  v_me_base := (v_me ->> 'base')::numeric;
  v_me_base := public.football_condition_adjust(v_club.id, v_me_base);
  v_me_att  := (v_me ->> 'att')::numeric;
  v_me_def  := (v_me ->> 'def')::numeric;

  if v_opp_entry.club_id is not null then
    v_opp_base := (public.football_cup_club_strength(v_opp_entry.club_id) ->> 'base')::numeric;
    v_opp_att  := (public.football_cup_club_strength(v_opp_entry.club_id) ->> 'att')::numeric;
    v_opp_def  := (public.football_cup_club_strength(v_opp_entry.club_id) ->> 'def')::numeric;
  else
    -- فريق AI: قوته من ai_rating مع تشويش بسيط
    v_opp_base := v_opp_entry.ai_rating;
    v_opp_att  := v_opp_entry.ai_rating + (random() * 6 - 3);
    v_opp_def  := v_opp_entry.ai_rating + (random() * 6 - 3);
  end if;

  -- المتوقع: قوة هجومك ضد دفاع الخصم (ومعكوسه) — نفس معادلة db/140
  v_exp_mine := least(4.5, greatest(0.3,
    1.25 * power(greatest(30, v_me_att) / greatest(30, v_opp_def), 2.2)));
  v_exp_opp  := least(4.5, greatest(0.3,
    1.25 * power(greatest(30, v_opp_att) / greatest(30, v_me_def), 2.2)));

  -- محاكاة ٩٠ دقيقة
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
        'text', '😔 جول لـ ' || v_opp_name));
    end if;
    if random() < 0.0025 then
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'yellow', 'side', 'me',
        'text', '🟨 كارت أصفر'));
    end if;
  end loop;

  v_events := v_events || jsonb_build_array(jsonb_build_object(
    'minute', 90, 'type', 'fulltime', 'side', 'none', 'text', '📢 صافرة النهاية'));

  -- 💬 التعادل → ركلات ترجيح مبسطة (عشوائي بتحيز للقوة):
  --    احتمال ماكسبش الترجيح = قوتي الأساسية / (قوتي + قوة الخصم).
  if v_my_goals = v_opp_goals then
    v_pens := true;
    v_pens_win := random() < (v_me_base / (v_me_base + v_opp_base));
    v_i_win := v_pens_win;
    v_events := v_events || jsonb_build_array(jsonb_build_object(
      'minute', 120, 'type', 'goal', 'side', case when v_pens_win then 'me' else 'opp' end,
      'text', '🥅 ٩٠ دقيقة بدون حسم — ركلات الترجيح بتحسمها '
        || case when v_pens_win then v_club.name else v_opp_name end));
  else
    v_i_win := (v_my_goals > v_opp_goals);
  end if;

  -- كتابة النتيجة (من منظور home/away)
  v_hg := case when v_i_am_home then v_my_goals else v_opp_goals end;
  v_ag := case when v_i_am_home then v_opp_goals else v_my_goals end;

  update public.football_cup_matches
     set home_goals = v_hg, away_goals = v_ag, played = true
   where id = v_m.id;

  v_winner_slot := case when v_i_win then v_entry.slot else v_opp_slot end;
  v_loser_slot  := case when v_i_win then v_opp_slot else v_entry.slot end;

  perform public.football_cup_propagate(v_m.id, v_winner_slot);

  -- النهائي → إغلاق البطولة + مكافأة البطل
  if v_m.round = 3 then
    perform public.football_cup_finalize(v_cup.id, v_winner_slot, v_loser_slot);
    if v_i_win then
      begin
        select awarded into v_coins
          from public.award_coins('football_cup_win', v_cup.id::text)
        limit 1;
      exception when others then
        v_coins := 0; -- السقف خلص (١/يوم) — البطولة بتتسجل من غير كوينز
      end;
    end if;
  end if;

  -- 🤖 حسم باقي مباريات الـ AI vs AI — وبنكمل لحد ما مافيش حاجة تتسمّى
  --    (لو المستخدم الوحيد خرج بدري، البطولة تكتمل لوحدها)
  loop
    v_resolved := false;
    for v_am in
      select m2.*, eh.ai_rating as h_ai, ea.ai_rating as a_ai
        from public.football_cup_matches m2
        join public.football_cup_entries eh on eh.cup_id = m2.cup_id and eh.slot = m2.home_slot
        join public.football_cup_entries ea on ea.cup_id = m2.cup_id and ea.slot = m2.away_slot
       where m2.cup_id = v_cup.id
         and not m2.played
         and eh.club_id is null and ea.club_id is null
         and (m2.round = 1 or not exists (
           select 1 from public.football_cup_matches f
            where f.next_match_id = m2.id and not f.played))
    loop
      v_h_rating := greatest(30, v_am.h_ai);
      v_a_rating := greatest(30, v_am.a_ai);
      v_exp_h := least(4.5, greatest(0.3, 1.25 * power(v_h_rating / v_a_rating, 2.2)));
      v_exp_a := least(4.5, greatest(0.3, 1.25 * power(v_a_rating / v_h_rating, 2.2)));
      v_hg2 := 0; v_ag2 := 0;
      for v_minute in 1..90 loop
        if random() < v_exp_h / 90.0 then v_hg2 := v_hg2 + 1; end if;
        if random() < v_exp_a / 90.0 then v_ag2 := v_ag2 + 1; end if;
      end loop;

      if v_hg2 = v_ag2 then
        -- تعادل بين فريقين AI: ترجيح مبسط بتحيز للقوة (نفس المنهجية فوق)
        if random() < (v_h_rating / (v_h_rating + v_a_rating)) then
          v_winner_slot := v_am.home_slot;
        else
          v_winner_slot := v_am.away_slot;
        end if;
      elsif v_hg2 > v_ag2 then
        v_winner_slot := v_am.home_slot;
      else
        v_winner_slot := v_am.away_slot;
      end if;

      update public.football_cup_matches
         set home_goals = v_hg2, away_goals = v_ag2, played = true
       where id = v_am.id;
      perform public.football_cup_propagate(v_am.id, v_winner_slot);

      if v_am.round = 3 then
        perform public.football_cup_finalize(v_cup.id, v_winner_slot,
          case when v_winner_slot = v_am.home_slot then v_am.away_slot else v_am.home_slot end);
      end if;
      v_resolved := true;
    end loop;
    exit when not v_resolved;
  end loop;

  perform public.football_state_after_match(v_club.id,
    case when v_i_win then 'win' else 'loss' end, v_my_goals, v_opp_goals);
  return jsonb_build_object(
    'cup_id', v_cup.id, 'match_id', v_m.id, 'round', v_m.round,
    'opponent', v_opp_name,
    'my_goals', v_my_goals, 'opp_goals', v_opp_goals,
    'result', case when v_i_win then 'win' else 'loss' end,
    'pens', v_pens,
    'pens_win', case when v_pens then v_pens_win else null end,
    'events', v_events, 'coins', v_coins,
    'cup_status', (select status from public.football_cups where id = v_cup.id),
    'placement', (select placement from public.football_cup_entries
                   where cup_id = v_cup.id and club_id = v_club.id)
  );
end;
$function$
;

-- =================.train =================
CREATE OR REPLACE FUNCTION public.football_train(p_player_id uuid, p_stat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  perform public.football_state_refresh(v_club);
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
  -- OSM-core: لاعب مرهق بيكسب أقل من التدريب
  if coalesce(v_p.fatigue, 100) < 40 then v_gain := least(v_gain, 1); end if;

  v_attrs := jsonb_set(v_p.attrs, array[p_stat], to_jsonb(v_stat_val + v_gain));

  update public.football_players
     set attrs = v_attrs,
         overall = least(v_p.potential, v_p.overall + 1),
         value = v_p.value + 25,
         salary = greatest(2, ceil((v_p.value + 25) / 50.0)::int)
   where id = v_p.id;

  -- OSM-core: التدريب بياخد من طاقة اللاعب شوية
  update public.football_players set fatigue = greatest(10, coalesce(fatigue, 100) - 3) where id = v_p.id;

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
$function$
;

COMMIT;
