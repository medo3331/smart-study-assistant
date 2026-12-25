-- ═══════════════════════════════════════════════════════════════════
-- 153 — جوايز الجنيه في الكأس والمواسم (تكملة db/151)
-- ═══════════════════════════════════════════════════════════════════
-- الجنيه المصري = عملة كرة القدم داخل اللعبة (مش فلوس حقيقية ولا شرا بالفلوس).
-- الدالتين منسوختين حرفيًا من pg_get_functiondef الحية مع نقطة تعديل واحدة
-- موثقة بـ «💵 db/153» في كل دالة:
--   football_cup_play     → تذاكر + جايزة فوز كل دور + ٣٠م للبطل
--   football_season_play  → تذاكر + جايزة فوز كل جولة + ٥٠م للبطل
-- التوقيعات والمنطق زي ما هي بالظبط — الجنيه في exception بلَع
-- (مفيش جنيه = الماتش مبيتعطلش).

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
  v_cash       bigint := 0;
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

  -- ═══ 💵 db/153 — نقطة التعديل الوحيدة عن النسخة الحية (pg_get_functiondef) ═══
  -- الجنيه = عملة كرة القدم داخل اللعبة (مش فلوس حقيقية). تذاكر + جايزة فوز كل دور.
  begin
    v_cash := v_cash + public.football_cash_earn('football_tickets',
        public.football_stadium_capacity(
          public.football_facility_level(v_club.id, 'main_stadium'))::bigint * 150,
        v_m.id::text,
        jsonb_build_object('round', v_m.round, 'opponent', v_opp_name));
  exception when others then
    v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
  end;
  if v_i_win then
    begin
      v_cash := v_cash + public.football_cash_earn('football_match_cash',
          least(5000000, 2000000 + greatest(0, round(v_opp_base)::int - 45) * 100000),
          v_m.id::text,
          jsonb_build_object('round', v_m.round, 'opponent', v_opp_name, 'opp_rating', round(v_opp_base)::int));
    exception when others then
      v_cash := v_cash + 0;
    end;
  end if;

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
      -- 💵 db/153 — جايزة بطل الكأس: ٣٠م جنيه
      begin
        v_cash := v_cash + public.football_cash_earn('football_cup_cash', 30000000,
            v_cup.id::text, jsonb_build_object('round', v_m.round));
      exception when others then
        v_cash := v_cash + 0;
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
    'events', v_events, 'coins', v_coins, 'cash', v_cash,
    'cup_status', (select status from public.football_cups where id = v_cup.id),
    'placement', (select placement from public.football_cup_entries
                   where cup_id = v_cup.id and club_id = v_club.id)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.football_season_play()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  v_cash      bigint := 0;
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

  -- ═══ 💵 db/153 — نقطة التعديل الوحيدة عن النسخة الحية (pg_get_functiondef) ═══
  -- الجنيه = عملة كرة القدم داخل اللعبة (مش فلوس حقيقية). تذاكر + جايزة فوز.
  begin
    v_cash := v_cash + public.football_cash_earn('football_tickets',
        public.football_stadium_capacity(
          public.football_facility_level(v_club.id, 'main_stadium'))::bigint * 150,
        v_fix.id::text,
        jsonb_build_object('opponent', v_opp.club_name));
  exception when others then
    v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
  end;
  if v_my_goals > v_opp_goals then
    begin
      v_cash := v_cash + public.football_cash_earn('football_match_cash',
          least(5000000, 2000000 + greatest(0, v_opp_rating - 45) * 100000),
          v_fix.id::text,
          jsonb_build_object('opponent', v_opp.club_name, 'opp_rating', v_opp_rating));
    exception when others then
      v_cash := v_cash + 0;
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
      -- 💵 db/153 — جايزة بطل الدوري: ٥٠م جنيه
      begin
        v_cash := v_cash + public.football_cash_earn('football_season_cash', 50000000,
            v_season.id::text, jsonb_build_object('season', v_season.number));
      exception when others then
        v_cash := v_cash + 0;
      end;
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
    'events', v_events, 'coins', v_coins, 'cash', v_cash,
    'others', v_others,
    'season_done', v_done,
    'champion', v_champion,
    'user_rank', v_rank,
    'outcome', v_outcome,
    'next_tier', v_next_tier,
    'new_season_id', v_new_season_id);
end;
$function$;
