-- ============================================================================
-- 152 — REALISTIC PLAYER NAMES ⚽🪪 (أسماء لاعبين واقعية حسب الجنسية)
-- التاريخ: نوفمبر ٢٠٢٦
--
-- المشكلة: توليد الأسماء في db/137 (football_spawn_player) و db/148
-- (football_transfer_pool) كان بيمزج اسم أول عربي مع لقب خيالي (آدم
-- ستيرلينغ، يوسف فانتوم…) — خلطة غير منطقية.
--
-- الحل هنا (كل التعديلات create or replace — ممنوع لمس ملفات db/137-148 نفسها):
--   ١) football_player_name(p_nation) — مولّد أسماء واقعية مرتبط بالجنسية:
--      لكل جنسية من الجنسيات الـ ١٢ (نفس مصفوفة v_nation في db/137) قائمة
--      أسماء أول وألقاب شائعة تمامًا — مفيش أسماء نجوم حقيقيين بالحرف.
--   ٢) football_player_nation(p_id) — جنسية ثابتة مشتقة من الـ id (بدون
--      عمود مخزّن): نفس اللاعب بيرجع له نفس الجنسية دايمًا.
--   ٣) create or replace لـ football_spawn_player و football_transfer_pool
--      (نسخة حية من pg_get_functiondef + تعديل موثّق واحد: الاسم من
--      football_player_name — الجنسية تُختار عشوائيًا وتُخطّ مع الاسم).
--   ٤) football_names_refresh() — RPC security definer callable من
--      authenticated لمالك النادي: يعيد تسمية لاعبي ناديك + لاعبي العالم
--      غير المتفاوض عليهم بأسماء واقعية حسب الجنسية الثابتة من الـ id.
--      ⚠️ بيرفض النداء لو المستخدم معهوش نادي.
--
-- ملاحظة: الجنسية مش مخزّنة في football_players/football_world_players —
-- بنشتقها من الـ id (دالة ثابتة) عشان الـ refresh يحافظ على نفس الجنسية
-- في كل نداء. الواجهة بتعرض الاسم كما هو — مفيش تغيير واجهات.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_player_nation(p_id) — جنسية ثابتة من الـ id (md5 → رقم ٠..١١)
--    دالة داخلية (security definer + revoked من public).
-- ----------------------------------------------------------------------------
create or replace function public.football_player_nation(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select (array[
    'مصر','المغرب','السعودية','الجزائر','البرازيل','فرنسا',
    'إسبانيا','إنجلترا','اليابان','نيجيريا','البرتغال','ألمانيا'
  ])[1 + (abs(('x' || substr(md5(p_id::text), 1, 8))::bit(32)::bigint) % 12)::int];
$$;

-- ----------------------------------------------------------------------------
-- ٢) football_player_name(p_nation) — اسم كامل واقعي حسب الجنسية.
--    قوائم شائعة تمامًا (٦–٨ أسماء أول + ٦–٨ ألقاب لكل جنسية) — مفيش
--    تركيبة اسم لاعب مشهور حقيقي. جنسية غير معروفة/null → جنسية عشوائية.
--    دالة داخلية (security definer + revoked من public).
-- ----------------------------------------------------------------------------
create or replace function public.football_player_name(p_nation text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_catalog
as $$
declare
  v_first text[];
  v_last  text[];
  v_nation text;
  v_pool   text[] := array[
    'مصر','المغرب','السعودية','الجزائر','البرازيل','فرنسا',
    'إسبانيا','إنجلترا','اليابان','نيجيريا','البرتغال','ألمانيا'
  ];
begin
  v_nation := coalesce(p_nation, '');

  case v_nation
    when 'مصر' then
      v_first := array['محمود','كريم','أحمد','حسام','عمرو','شريف','طارق','مصطفى'];
      v_last  := array['السقا','عبد الله','الجندي','حمداني','بدوي','عيسى','الشاذلي','فاروق'];
    when 'المغرب' then
      v_first := array['ياسين','أيوب','حمزة','مهدي','زكرياء','أمين','يونس','رضا'];
      v_last  := array['العلمي','بنعمر','الحدادي','الزروالي','التازي','الفاسي','الإدريسي','بوزيد'];
    when 'السعودية' then
      v_first := array['فهد','سلطان','عبد الرحمن','خالد','مشعل','بدر','تركي','ماجد'];
      v_last  := array['القحطاني','الحربي','العتيبي','الدوسري','المطيري','الغامدي','بافرج','الشهري'];
    when 'الجزائر' then
      v_first := array['رياض','إسماعيل','سفيان','بلال','حكيم','نبيل','عبد الرؤوف','ياسين'];
      v_last  := array['بن عيسى','حمداوي','زروقي','بلقاسم','مرابط','قادير','بوعلام','مسعودي'];
    when 'البرازيل' then
      v_first := array['رافائيل','غابرييل','لوكاس','ماتيوس','جواو','أندرسون','فيليبي','كايو'];
      v_last  := array['سيلفا','سانتوس','أوليفيرا','بيريرا','كوستا','فيريرا','ريبيرو','كاردوسو'];
    when 'فرنسا' then
      v_first := array['أنطوان','ثيو','جول','أليكس','ماكسيم','فلوران','أدريان','لوكا'];
      v_last  := array['مارشان','دوفور','ليكومت','رينو','بونالد','شاربنتييه','مورو','لافيل'];
    when 'إسبانيا' then
      v_first := array['ألفارو','ماركو','بيدرو','إيكر','خافي','أنتونيو','خوسيه','روبين'];
      v_last  := array['مورينو','نافارو','هيريرا','مولينا','سوتو','كامبوس','ريباس','إغليسياس'];
    when 'إنجلترا' then
      v_first := array['جيمس','هاري','أليستر','كايل','رايان','توم','جيك','أوين'];
      v_last  := array['ووكر','بينر','ميتشل','فوستر','هدسون','بارنز','كولمان','إيفريت'];
    when 'اليابان' then
      v_first := array['يوتا','رين','كايتو','شون','هاروتو','سويا','دايكي','ماساكي'];
      v_last  := array['تاناكا','ساتو','ناكامورا','ياماموتو','كوباياشي','إيتو','هاياشي','أوكادا'];
    when 'نيجيريا' then
      v_first := array['إيميكا','تشيدي','أوليسي','جيد','ناييت','أومارو','إيكين','سولومون'];
      v_last  := array['أوكافور','نواجوكو','أديبايو','أولاديبو','بالوغون','أوبينا','أديغون','تشوكوو'];
    when 'البرتغال' then
      v_first := array['أندريه','نونو','روي','ماتيوس','أفونسو','غونكالو','دييغو','تياغو'];
      v_last  := array['ماتشادو','سوزا','تافاريس','بينتو','مورا','كاردوزو','فونسيكا','ألميدا'];
    when 'ألمانيا' then
      v_first := array['لوكاس','يان','ماكس','فيليكس','نيكلاس','تيمو','لينارد','إيميل'];
      v_last  := array['شنايدر','فيبر','هوفمان','فاغنر','بيكر','شولتسه','لانغ','زيلر'];
    else
      -- جنسية مش معروفة أو null → جنسية عشوائية من الـ ١٢ (نداء واحد أقصى)
      return public.football_player_name(
        v_pool[1 + floor(random() * array_length(v_pool, 1))::int]
      );
  end case;

  return v_first[1 + floor(random() * array_length(v_first, 1))::int] || ' ' ||
         v_last[1 + floor(random() * array_length(v_last, 1))::int];
end;
$$;

revoke all on function public.football_player_nation(uuid) from public;
revoke all on function public.football_player_name(text) from public;

-- ----------------------------------------------------------------------------
-- ٣) football_spawn_player — نفس النسخة الحية من db/137 (pg_get_functiondef)
--    مع تعديل موثّق واحد: ✏️ الاسم من football_player_name(v_nation_pick)
--    — جنسية عشوائية من نفس مصفوفة v_nation وتُخطّ مع الاسم. باقي المنطق
--    (bands/سمات/قيمة/راتب) زي ما هو حرفيًا.
-- ----------------------------------------------------------------------------
create or replace function public.football_spawn_player(
  p_club_id  uuid,
  p_rarity   text,
  p_position text,
  p_slot     text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid        uuid;
  v_band       int[] := public.football_rarity_band(p_rarity);
  v_overall    int;
  v_pot_gap    int;
  -- ✏️ (db/152) مولّد الأسماء الواقعية: مصفوفة الجنسيات + اسم من football_player_name
  v_nation     text[] := array['مصر','المغرب','السعودية','الجزائر','البرازيل','فرنسا','إسبانيا','إنجلترا','اليابان','نيجيريا','البرتغال','ألمانيا'];
  v_nation_pick text;
  v_attrs      jsonb;
  v_base       int;
  v_pid        uuid;
  v_key        text;
begin
  select user_id into v_uid from public.football_clubs where id = p_club_id;
  if v_uid is null then
    raise exception 'football_spawn_player: النادي مش موجود';
  end if;

  v_overall := v_band[1] + floor(random() * (v_band[2] - v_band[1] + 1))::int;
  v_pot_gap := case p_rarity
    when 'common' then 6 + floor(random() * 9)::int
    when 'uncommon' then 4 + floor(random() * 7)::int
    when 'rare' then 3 + floor(random() * 5)::int
    when 'epic' then 2 + floor(random() * 4)::int
    else 0 + floor(random() * 3)::int
  end;

  -- السمات: المركز الأساسي أعلى سمّة، والباقي حواليه بفجوة (gk للحارس)
  for v_key in select unnest(array['spd','sho','dri','pas','def','phy','gk']) loop
    v_base := greatest(30, least(97,
      case when v_key = (case p_position
              when 'ST' then 'sho' when 'LW' then 'sho' when 'RW' then 'sho'
              when 'GK' then 'gk'
              when 'CB' then 'def' when 'LB' then 'def' when 'RB' then 'def'
              when 'DM' then 'def' when 'CM' then 'pas' when 'AM' then 'dri'
              when 'LM' then 'pas' when 'RM' then 'pas'
              else 'sho' end)
        then v_overall + floor(random() * 4)::int
        else greatest(30, v_overall - 2 - floor(random() * 9)::int)
      end));
    v_attrs := jsonb_set(coalesce(v_attrs, '{}'::jsonb), array[v_key], to_jsonb(v_base));
  end loop;

  v_base := public.football_rarity_price(p_rarity);

  -- ✏️ (db/152): جنسية عشوائية + اسم واقعي مرتبط بيها (بدل الخلطة الخيالية)
  v_nation_pick := v_nation[1 + floor(random() * array_length(v_nation, 1))::int];

  insert into public.football_players
    (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, salary, squad_slot)
  values (
    p_club_id,
    public.football_player_name(v_nation_pick),
    p_position,
    18 + floor(random() * 15)::int,
    case when random() < 0.75 then 'right' else 'left' end,
    p_rarity,
    v_overall,
    v_attrs,
    least(99, v_overall + v_pot_gap),
    v_base,
    greatest(2, ceil(v_base / 50.0)::int),
    p_slot
  )
  returning id into v_pid;

  return v_pid;
end;
$$;

-- ----------------------------------------------------------------------------
-- ٤) football_transfer_pool — نفس النسخة الحية من db/148 (pg_get_functiondef)
--    مع تعديل موثّق واحد: ✏️ الاسم من football_player_name(v_nation_pick)
--    — جنسية عشوائية لكل لاعب في الـ Pool. باقي المنطق (الندرة/القيمة/
--    الفاوضات) زي ما هو حرفيًا.
-- ----------------------------------------------------------------------------
create or replace function public.football_transfer_pool(p_refresh bool default false)
returns setof public.football_world_players
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid    uuid := auth.uid();
  v_club   uuid;
  v_have   int;
  v_need   int;
  v_i      int;
  v_roll   numeric;
  v_rarity text;
  v_band   int[];
  v_overall int;
  v_pot_gap int;
  v_age    int;
  v_value  int;
  v_key    text;
  v_base   int;
  v_attrs  jsonb;
  v_pos    text;
  -- ✏️ (db/152) مولّد الأسماء الواقعية: مصفوفة الجنسيات + اسم من football_player_name
  v_nation text[] := array['مصر','المغرب','السعودية','الجزائر','البرازيل','فرنسا','إسبانيا','إنجلترا','اليابان','نيجيريا','البرتغال','ألمانيا'];
  v_clubs  text[] := array['Inter Volcano','Real Sirocco','Atlético Nova','Borussia Mysteria','Olympique Mirage','Cairo Comets','Riyadh Rovers','Casablanca Storm','Tokyo Zenith','São Paulo Specter','London Lions','Marseille Mist','Milan Meteor','Berlin Bolt','Amman Falcones','Dakar Dynamo','Seville Sultans','Porto Phantom'];
  v_positions text[] := array['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
begin
  if v_uid is null then
    raise exception 'football_transfer_pool: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_transfer_pool: الزائر مالوش سوق انتقالات — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_transfer_pool: معكش نادي';
  end if;

  -- الـ refresh: يستبدل اللي ماتفاوضش عليهم فقط (اللي عليهم فاوضات بيفضلوا)
  if p_refresh then
    delete from public.football_world_players w
     where w.user_id = v_uid
       and not exists (
         select 1 from public.football_transfer_bids b
          where b.world_player_id = w.id
       );
  end if;

  select count(*) into v_have
    from public.football_world_players where user_id = v_uid;
  v_need := 24 - v_have;

  for v_i in 1..greatest(0, v_need) loop
    -- توزيع الندرة الموزون — زي السوق السريع في db/137 (مع Mythic نادر جدًا)
    v_roll := random();
    v_rarity := case
      when v_roll < 0.40 then 'common'
      when v_roll < 0.70 then 'uncommon'
      when v_roll < 0.88 then 'rare'
      when v_roll < 0.965 then 'epic'
      when v_roll < 0.995 then 'legendary'
      else 'mythic'
    end;

    v_band := public.football_rarity_band(v_rarity);
    v_overall := v_band[1] + floor(random() * (v_band[2] - v_band[1] + 1))::int;
    v_age := 17 + floor(random() * 18)::int; -- ١٧..٣٤

    -- فجوة الـ Potential: أصغر سنًا = سقف تطور أعلى (فلسفة OSM)
    v_pot_gap := case
      when v_age <= 20 then 5 + floor(random() * 8)::int
      when v_age <= 24 then 3 + floor(random() * 6)::int
      when v_age <= 29 then 1 + floor(random() * 4)::int
      else floor(random() * 2)::int
    end;

    -- المركز الأول ثم السمات: سمة المركز الأساسية أعلى حوالين الـ Overall
    -- والباقي تحت — نفس مولّد السمات في db/137 (football_spawn_player)
    v_pos := v_positions[1 + floor(random() * array_length(v_positions, 1))::int];
    for v_key in select unnest(array['spd','sho','dri','pas','def','phy','gk']) loop
      v_base := greatest(30, least(97,
        case when v_key = (case v_pos
                when 'ST' then 'sho' when 'LW' then 'sho' when 'RW' then 'sho'
                when 'GK' then 'gk'
                when 'CB' then 'def' when 'LB' then 'def' when 'RB' then 'def'
                when 'DM' then 'def' when 'CM' then 'pas' when 'AM' then 'dri'
                when 'LM' then 'pas' when 'RM' then 'pas'
                else 'sho' end)
          then v_overall + floor(random() * 4)::int
          else greatest(30, v_overall - 2 - floor(random() * 9)::int)
        end));
      v_attrs := jsonb_set(coalesce(v_attrs, '{}'::jsonb), array[v_key], to_jsonb(v_base));
    end loop;

    -- 💰 القيمة من السيرفر: سعر الندرة × معامل العمر × معامل الهامش التطوري
    v_value := greatest(20, round(
      public.football_rarity_price(v_rarity)
      * (case
           when v_age <= 21 then 1.15
           when v_age <= 25 then 1.05
           when v_age <= 29 then 0.95
           else 0.80 end)
      * (0.90 + (least(99, v_overall + v_pot_gap) - v_overall) * 0.03)
    )::int / 10) * 10;

    insert into public.football_world_players
      (user_id, name, position, age, foot, rarity, overall, potential, attrs, value, world_club_name)
    values (
      v_uid,
      -- ✏️ (db/152): جنسية عشوائية + اسم واقعي مرتبط بيها
      public.football_player_name(
        v_nation[1 + floor(random() * array_length(v_nation, 1))::int]
      ),
      v_pos,
      v_age,
      case when random() < 0.75 then 'right' else 'left' end,
      v_rarity, v_overall, least(99, v_overall + v_pot_gap),
      v_attrs, v_value,
      v_clubs[1 + floor(random() * array_length(v_clubs, 1))::int]
    );
  end loop;

  return query
    select * from public.football_world_players
     where user_id = v_uid
     order by overall desc;
end;
$$;

-- ----------------------------------------------------------------------------
-- ٥) football_names_refresh — إعادة تسمية لاعبيك بأسماء واقعية (RPC callable
--    من authenticated لمالك النادي). الجنسية مش مخزّنة — ثابتة من الـ id
--    (football_player_nation) فنفس اللاعب بنفس الجنسية في كل نداء.
--    بيمر كمان على لاعبي العالم (football_world_players) غير المتفاوض عليهم.
-- ----------------------------------------------------------------------------
create or replace function public.football_names_refresh()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid         uuid := auth.uid();
  v_club        uuid;
  v_club_count  int := 0;
  v_world_count int := 0;
begin
  if v_uid is null then
    raise exception 'football_names_refresh: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_names_refresh: الزائر مالوش نادي — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_names_refresh: معكش نادي';
  end if;

  -- ١) لاعبو النادي — كل واحد باسم واقعي على جنسياته الثابتة من الـ id
  with renamed as (
    update public.football_players
       set name = public.football_player_name(public.football_player_nation(id))
     where club_id = v_club
    returning 1
  )
  select count(*) into v_club_count from renamed;

  -- ٢) لاعبو العالم (الـ Pool) — غير المتفاوض عليهم فقط (نفس شرط الـ refresh في db/148)
  with renamed as (
    update public.football_world_players w
       set name = public.football_player_name(public.football_player_nation(w.id))
     where w.user_id = v_uid
       and not exists (
         select 1 from public.football_transfer_bids b
          where b.world_player_id = w.id
       )
    returning 1
  )
  select count(*) into v_world_count from renamed;

  return jsonb_build_object('club_players', v_club_count, 'world_players', v_world_count);
end;
$$;

revoke all on function public.football_names_refresh() from public;
grant execute on function public.football_names_refresh() to authenticated;

COMMIT;
