-- ============================================================================
-- 154 — ⚡ الماتش السريع (Quick Match) — Magic Football
--
-- ماتش فوري ضد خصم AI في أي وقت — من غير موسم ولا دوري ولا صديق ولا كأس:
--   ١) RPC football_quick_play(): نفس محرك football_match_play الحي
--      (pg_get_functiondef — النسخة اللي فيها جنيه db/151 وحالة db/146)
--      بنقطة تعديل واحدة: الخصم **مولّد** (اسم/إيموجي/لون عشوائي من قايمة
--      أندية خيالية + قوة ±٦ من قوتك، محصورة ٤٢–٨٨) بدل خصم المحرك العادي.
--   ٢) نفس المحاكاة: ٩٠ دقيقة بأحداث بالدقائق ونفس جمل السكورر
--      («⚽ جول! {اللاعب} يسجّل لـ {النادي}») + تكتيك النادي + حالة الفريق
--      (football_state_refresh قبل + football_condition_adjust على القوة
--      + football_state_after_match بعد — إرهاق/معنويات/فورمة + XP المدير).
--   ٣) الجوايز — نفس نمط db/151 بالحرف:
--        تذاكر الملعب = سعة main_stadium × ١٥٠ ج (football_tickets)
--        جايزة الفوز  = min(٥م، ٢م + (قوة الخصم − ٤٥) × ١٠٠ ألف) (football_match_cash)
--        كلها عبر football_cash_earn (definer) ببلع exception — الجنيه مبيوقفش الماتش.
--        كوينز الفوز عبر award_coins('football_win', match_id) ببلع exception السقف.
--        🔒 ممنوع أي كتابة مباشرة في coin_ledger أو football_cash_ledger هنا.
--   ٤) الماتش بيتسجل في football_matches **كما هو** — الجدول مش بيتعدل
--      (نفس أعمدة محرك الماتش db/140: opponent/my_goals/opp_goals/result/
--       team_rating/opp_rating/tactics/events) — الخصم المولّد اسمه بيتكتب
--      في opponent، وإيموجي/لونه بيرجعوا في الريسبونس بس (عرض).
--   ٥) السقف: ٦ ماتشات سريعة/يوم — بيُحسب من football_matches لصاحب النادي
--      النهاردة (يوم القاهرة). ماتشات المحرك العادي (⚽ انزل الملعب) بتتسجل
--      في نفس الجدول فبتدخل العدّاد كمان — السقف مشترك ومقصود (عقلاني).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ⚡ football_quick_play — ماتش سريع ضد خصم AI مولّد
-- ----------------------------------------------------------------------------
create or replace function public.football_quick_play()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_club  public.football_clubs%rowtype;
  v_gk    numeric; v_def numeric; v_mid numeric; v_att numeric;
  v_defn  int; v_midn int; v_attn int;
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
  v_cash   bigint := 0;
  -- ⚡ قايمة الأندية الخيالية (١٠ أندية — مطابقة لـ QUICK_AI_CLUBS في
  --    lib/games/football-quick.ts — الاختبارات بتضمن التطابق SQL↔lib)
  v_opp_names   text[] := array['Red Wolves','Thunder United','Cairo Eagles','Neon City','Shadow Wolves','Royal Magic','Pharaoh FC','Cyber United','Blue Titans','Legends FC'];
  v_opp_emojis  text[] := array['🐺','⚡','🦅','🌃','🌑','👑','🏺','🤖','🔵','🏆'];
  v_opp_colors  text[] := array['#ef4444','#f59e0b','#10b981','#22d3ee','#6b7280','#a855f7','#eab308','#3b82f6','#2563eb','#f97316'];
  v_i       int;
  v_opp_name  text;
  v_opp_emoji text;
  v_opp_color text;
  -- ⚡ السقف اليومي
  v_quick_cap   int := 6;
  v_quick_today int;
begin
  if v_uid is null then
    raise exception 'football_quick_play: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_quick_play: الزائر مايلعبش — سجّل حساب';
  end if;

  select * into v_club from public.football_clubs where user_id = v_uid;
  if not found then
    raise exception 'football_quick_play: معكش نادي — اعمل ناديك الأول';
  end if;

  -- OSM-core (db/146): استرجاع اللياقة حسب الأيام الفايضة قبل الماتش
  perform public.football_state_refresh(v_club.id);

  -- التشكيلة لازم مكتملة ١١ وفيها لاعبين في كل خط (نفس عقد db/140)
  select count(*) into v_attn from public.football_players
   where club_id = v_club.id and squad_slot is not null;
  if v_attn < 11 then
    raise exception 'football_quick_play: التشكيلة ناقصة (%/١١) — ظبطها في Squad', v_attn;
  end if;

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
    raise exception 'football_quick_play: التشكيلة لازم فيها لاعبين في كل خط (دفاع/وسط/هجوم)';
  end if;

  -- ⚡ السقف: ٦ ماتشات سريعة/يوم — عدّاد اليوم من football_matches لصاحب النادي
  --    (يوم القاهرة — نفس حارس السقف في award_coins/cairo_day)
  select count(*) into v_quick_today
    from public.football_matches
   where user_id = v_uid
     and created_at >= (public.cairo_day()::timestamp at time zone 'Africa/Cairo');
  if v_quick_today >= v_quick_cap then
    raise exception 'football_quick_play: السقف اليومي خلص (%/٦ ماتشات) — ارجع بكرة', v_quick_today;
  end if;

  v_mentality := v_club.mentality; v_pressing := v_club.pressing; v_tempo := v_club.tempo;

  -- تأثير التكتيك (نفس معادلة db/140)
  v_att := v_att + case v_mentality when 'attacking' then 4 when 'defensive' then -4 else 0 end
                  + case v_pressing when 'high' then 2 when 'low' then -1 else 0 end;
  v_def := v_def + case v_mentality when 'defensive' then 4 when 'attacking' then -3 else 0 end
                  + case v_pressing when 'high' then -2 when 'low' then 1 else 0 end;
  if v_tempo = 'fast' then v_att := v_att + 1; end if;
  if v_tempo = 'slow' then v_def := v_def + 1; end if;

  v_base := round((v_gk + v_def + v_mid + v_att) / 4.0)::int;
  -- حالة الفريق بتأثر: لياقة/معنويات الأساسيين (٩٢٪–١٠٠٪ من القوة) — db/146
  v_base := public.football_condition_adjust(v_club.id, v_base)::int;

  -- ⚡ الخصم AI مولّد: اسم/إيموجي/لون عشوائي من القايمة،
  --    وقوته قريبة من قوتك ±٦ — محصورة بين ٤٢ و٨٨
  v_i := 1 + floor(random() * array_length(v_opp_names, 1))::int;
  v_opp_name  := v_opp_names[v_i];
  v_opp_emoji := v_opp_emojis[v_i];
  v_opp_color := v_opp_colors[v_i];
  v_opp_rating := least(88, greatest(42, v_base + floor(random() * 13 - 6)::int));
  v_opp_def := v_opp_rating + (random() * 6 - 3);
  v_opp_att := v_opp_rating + (random() * 6 - 3);

  -- المتوقع: قوة هجومك ضد دفاع الخصم (ومعكوسه) — نفس معادلة db/140
  v_exp_mine := 1.25 * power(greatest(30, v_att) / greatest(30, v_opp_def), 2.2);
  v_exp_opp  := 1.25 * power(greatest(30, v_opp_att) / greatest(30, v_def), 2.2);
  v_exp_mine := least(4.5, greatest(0.3, v_exp_mine));
  v_exp_opp  := least(4.5, greatest(0.3, v_exp_opp));

  -- محاكاة الدقائق — احتمال هدف لكل دقيقة = المتوقع/٩٠ (نفس المحرك)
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
        'text', '⚽ جول! ' || coalesce(v_scorer, 'لاعب') || ' يسجّل لـ ' || v_club.name));
    end if;
    if random() < v_exp_opp / 90.0 then
      v_opp_goals := v_opp_goals + 1;
      v_events := v_events || jsonb_build_array(jsonb_build_object(
        'minute', v_minute, 'type', 'goal', 'side', 'opp',
        'text', '😔 جول لـ ' || v_opp_name));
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

  -- ⚡ تسجيل الماتش في football_matches كما هو — الجدول مش بيتعدل (db/140)
  insert into public.football_matches
    (user_id, opponent, my_goals, opp_goals, result, team_rating, opp_rating, tactics, events)
  values (
    v_uid,
    v_opp_name,
    v_my_goals, v_opp_goals,
    case when v_my_goals > v_opp_goals then 'win' when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    v_base, v_opp_rating,
    jsonb_build_object('mentality', v_mentality, 'pressing', v_pressing, 'tempo', v_tempo),
    v_events
  )
  returning id into v_match;

  -- مكافأة الفوز بالكوينز — عبر award_coins بس (سقف ٢ فوز/يوم من db/141)
  -- البلع exception: السقف خلص / التكرار — الفوز بيتسجل من غير كوينز.
  if v_my_goals > v_opp_goals then
    begin
      select awarded into v_coins
        from public.award_coins('football_win', v_match::text)
      limit 1;
    exception when others then
      v_coins := 0; -- السقف خلص — الفوز بيتسجل من غير كوينز
    end;
  end if;

  -- ═══ 💵 الجنيه — نفس نمط db/151 بالحرف ═══
  -- ١) إيراد تذاكر الملعب عند كل ماتش: سعة main_stadium × ١٥٠ ج.
  -- ٢) جايزة الفوز: ٢م + (قوة الخصم − ٤٥) × ١٠٠ ألف — مقفولة عند ٥م.
  -- الجنيه مالوش سقف يومي — خارج award_coins/coin_source_rules بالكامل.
  begin
    v_cash := v_cash + public.football_cash_earn('football_tickets',
        public.football_stadium_capacity(
          public.football_facility_level(v_club.id, 'main_stadium'))::bigint * 150,
        v_match::text,
        jsonb_build_object('opponent', v_opp_name, 'quick', true));
  exception when others then
    v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
  end;
  if v_my_goals > v_opp_goals then
    begin
      v_cash := v_cash + public.football_cash_earn('football_match_cash',
          least(5000000, 2000000 + greatest(0, v_opp_rating - 45) * 100000),
          v_match::text,
          jsonb_build_object('opponent', v_opp_name, 'opp_rating', v_opp_rating, 'quick', true));
    exception when others then
      v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
    end;
  end if;

  -- OSM-core: تحديث حالة اللاعبين بعد الماتش + XP المدير (زي أي ماتش — db/146)
  perform public.football_state_after_match(v_club.id,
    case when v_my_goals > v_opp_goals then 'win' when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    v_my_goals, v_opp_goals);

  return jsonb_build_object(
    'match_id', v_match,
    'opponent', v_opp_name,
    'opp_emoji', v_opp_emoji,
    'opp_color', v_opp_color,
    'my_goals', v_my_goals, 'opp_goals', v_opp_goals,
    'result', case when v_my_goals > v_opp_goals then 'win'
                   when v_my_goals = v_opp_goals then 'draw' else 'loss' end,
    'team_rating', v_base, 'opp_rating', v_opp_rating,
    'events', v_events, 'coins', v_coins, 'cash', v_cash,
    'quick_played_today', v_quick_today + 1,
    'quick_remaining', v_quick_cap - (v_quick_today + 1)
  );
end;
$$;

-- 🔒 security definer — القفل زي كل RPCs كرة القدم:
--    ممنوع من anon والزوار — authenticated بس.
revoke all on function public.football_quick_play() from public;
revoke all on function public.football_quick_play() from anon;
revoke all on function public.football_quick_play() from authenticated;
grant execute on function public.football_quick_play() to authenticated;

COMMIT;
