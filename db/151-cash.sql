-- ============================================================================
-- 151 — CASH ⚽💵 — الجنيه المصري: عملة كرة القدم الجديدة
-- التاريخ: ديسمبر ٢٠٢٦
--
-- ⚠️⚠️ القرار الاقتصادي المثبّت:
--   الجنيه المصري (cash) هنا **عملة داخل اللعبة (in-game cash) فقط** —
--   مفيش أي ربط بفلوس حقيقية، ولا شرا بالفلوس، ولا مسار دفع.
--   اللعبة كله دريمة (fantasy) — الأرقام مستوحاة من سوق الانتقالات المصري.
--
--   ١) الجنيه = عملة كرة القدم: قيم اللاعبين والشرا والبيع والفاوضات كلها
--      بالجنيه. الكوينز تفضل زي ما هي للمتجر التجميلي (db/143 store) و
--      Legend Pack والأركيد — مفيش أي حاجة هنا بتلمس الكوينز.
--   ٢) مكاسب الجنيه: جايزة فوز ماتش (٢–٥م حسب قوة الخصم) + إيراد تذاكر
--      الملعب عند كل ماتش (سعة الملعب × ١٥٠ ج) + جايزة موسم/دوري/كأس
--      (بطل دوري ٥٠م / كأس ٣٠م — محجوزة، شوف «مؤجل» تحت) + بيع لاعب
--      (نص القيمة). الصرف: شرا اللاعبين بس. مفيش دفع حقيقي.
--   ٣) الجنيه مالوش سقف يومي — خارج award_coins/coin_source_rules بالكامل.
--
-- 💱 جدول التحويل (مليون جنيه) — المعادلة المكتوبة: interpolation خطي
--    للـ Overall جوه band الندرة (نفس football_rarity_band في db/137):
--      common    (Overall 45–59) → 3–8م
--      uncommon  (Overall 60–69) → 10–20م
--      rare      (Overall 70–79) → 25–45م
--      epic      (Overall 80–87) → 50–90م
--      legendary (Overall 88–93) → 100–250م
--      mythic    (Overall 94–97) → 300–450م
--    value_egp = (low_m + (overall − low_ovr) / (high_ovr − low_ovr)
--                 × (high_m − low_m)) × 1,000,000  →  football_egp_value()
--
-- 💰 مقادير اقتصادية ثابتة:
--      رصيد بداية النادي: ٣٠,٠٠٠,٠٠٠ ج (حركة opening — source 'club_opening'
--        بتتزرع في أول نداء football_cash_balance لصاحب نادي).
--      سعة الملعب حسب المستوى (٠–٥): 8k/12k/18k/25k/35k/50k —
--        تذكرة ١٥٠ ج → إيراد تذاكر ١٫٢م–٧٫٥م لكل ماتش بيتلعب.
--      جايزة فوز ماتش: ٢م + (قوة الخصم − ٤٥) × ١٠٠ألف — سقف ٥م.
--      بطل دوري ٥٠م / كأس ٣٠م — 📌 مؤجل: محجوزة كثوابت في
--        lib/games/football-cash.ts ووثّقت هنا، وحقنها محتاج إعادة تعريف
--        football_cup_play/football_season_play (بطولات كاملة) — نطاق لاحق.
--
-- 🏗️ البنية (نفس فلسفة coin_wallets/coin_ledger في db/shop.sql):
--   football_cash_wallets — صف قفل لكل مستخدم (for update ضد الشرا المزدوج).
--   football_cash_ledger  — سجل الحركات (موجب كسب/سالب صرف)؛ الرصيد = المجموع.
--     RLS: مالك-بس قراءة. الكتابة عبر الدوال بس (مفيش policy كتابة).
--     🔒 فهرس فريد (user_id, source, ref_id): نفس المرجع مرة واحدة — بيقفل
--     تكرار جايزة نفس الماتش من الكونسول (نفس حماية coin_ledger).
--   football_cash_earn / football_cash_spend — security definer داخلية:
--     ممسوحين من كل الأدوار (public/anon/authenticated) — مستخدمين بس من
--     دوال كرة القدم الـ definer. مفيش grant لـ authenticated خالص.
--   football_cash_balance — الحساب + زرع opening (definer موثّق تحت).
--
-- ♻️ إعادة تعريف عبر create or replace (بنفس النسخ الحية من
--   pg_get_functiondef + نقطة تعديل واحدة موثّقة بـ «💵 db/151»):
--   football_spawn_player / football_market_refresh (db/137) — قيمة جنيه.
--   football_market_buy — اتقفل: الشرا بالكوينز اتحوّل للجنيه.
--   football_market_sell (db/137) — البيع بيجنيه.
--   football_transfer_pool / negotiate / list_own / tick / respond (db/148).
--   football_match_play (db/140) / football_league_play (db/142) — جايزة
--     الفوز + تذاكر الملعب. (football_cup_play/football_season_play مؤجلين
--     — جايزة الكأس والدوري محجوزة كثوابت فوق.)
--   ملفات db/137–148 نفسها متلمستش.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) خزينة الجنيه — محفظة القفل + السجل
-- ----------------------------------------------------------------------------
create table if not exists public.football_cash_wallets (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.football_cash_wallets enable row level security;

drop policy if exists "football_cash_wallets: owner reads" on public.football_cash_wallets;
create policy "football_cash_wallets: owner reads"
  on public.football_cash_wallets
  for select using (auth.uid() = user_id);

-- سجل حركات الجنيه — نفس فلسفة coin_ledger: الرصيد = مجموع الحركات.
-- amount موجب = كسب، سالب = صرف. مفيش source_type — الإشارة هي الحالة.
create table if not exists public.football_cash_ledger (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  source     text not null,
  amount     bigint not null check (amount <> 0), -- جنيه: موجب كسب / سالب صرف
  ref_id     text,
  metadata   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists football_cash_ledger_user_created_idx
  on public.football_cash_ledger (user_id, created_at desc);
create index if not exists football_cash_ledger_user_source_idx
  on public.football_cash_ledger (user_id, source, created_at);

-- 🔒 مرة واحدة لكل سبب — نفس حماية coin_ledger_source_ref_once_idx:
-- جايزة ماتش معين (ref = match id) أو opening تتكرر من الكونسول؟ مستحيل.
create unique index if not exists football_cash_ledger_source_ref_once_idx
  on public.football_cash_ledger (user_id, source, ref_id)
  where ref_id is not null;

alter table public.football_cash_ledger enable row level security;

drop policy if exists "football_cash_ledger: owner reads" on public.football_cash_ledger;
create policy "football_cash_ledger: owner reads"
  on public.football_cash_ledger
  for select using (auth.uid() = user_id);

-- مفيش سياسات كتابة خالص: insert/update/delete من الواجهة مقفولين بـ RLS —
-- الكتابة عبر الدوال الـ security definer بس.

-- ----------------------------------------------------------------------------
-- ٢) معادلة القيمة بالجنيه — مصدر واحد (الجدول فوق في تعليق الرأس)
-- ----------------------------------------------------------------------------
create or replace function public.football_egp_value(p_rarity text, p_overall int)
returns bigint
language sql
stable
set search_path = public, pg_catalog
as $$
  select (
    case p_overall is null or p_rarity is null
      when true then 0
      else
        case p_rarity
          when 'common'    then 3   + (p_overall - 45)::numeric / 14 * 5
          when 'uncommon'  then 10  + (p_overall - 60)::numeric / 9  * 10
          when 'rare'      then 25  + (p_overall - 70)::numeric / 9  * 20
          when 'epic'      then 50  + (p_overall - 80)::numeric / 7  * 40
          when 'legendary' then 100 + (p_overall - 88)::numeric / 5  * 150
          when 'mythic'    then 300 + (p_overall - 94)::numeric / 3  * 150
          else 3
        end
    end
  )::bigint * 1000000;
$$;

-- سعة الملعب حسب مستوى main_stadium (٠–٥) — مصدر واحد للإيراد
create or replace function public.football_stadium_capacity(p_level int)
returns int
language sql
immutable
set search_path = public, pg_catalog
as $$
  select case greatest(0, least(5, coalesce(p_level, 0)))
    when 0 then 8000  when 1 then 12000 when 2 then 18000
    when 3 then 25000 when 4 then 35000 else 50000
  end;
$$;

-- ----------------------------------------------------------------------------
-- ٣) دوال الخزينة الداخلية — security definer، ممنوعة على الكلاينت
-- ----------------------------------------------------------------------------

-- زرع رصيد بداية النادي (٣٠م) — أول نداء لأي دالة خزينة لصاحب نادي.
-- الفهرس الفريد (user_id, 'club_opening', user_id) بيضمن مرة واحدة.
create or replace function public.football_cash_opening()
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  if exists (select 1 from public.football_clubs where user_id = v_uid)
     and not exists (
       select 1 from public.football_cash_ledger
        where user_id = v_uid and source = 'club_opening'
     ) then
    insert into public.football_cash_ledger
      (user_id, source, amount, ref_id, metadata)
    values
      (v_uid, 'club_opening', 30000000, v_uid::text,
       jsonb_build_object('reason', 'رصيد بداية النادي — عملة داخل اللعبة'));
  end if;
end;
$$;

-- الكسب — security definer داخلية بس: مفيش grant لأي دور خارجي.
-- بترجّع المبلغ المضاف فعليًا (٠ لو المرجع مكرر — الفهرس الفريد).
create or replace function public.football_cash_earn(
  p_source   text,
  p_amount   bigint,
  p_ref      text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'football_cash_earn: لازم تكون داخل بحسابك';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'football_cash_earn: المبلغ لازم موجب (جنيه)';
  end if;
  -- مصادر مسموحة بس — مكاسب كرة القدم بالجنيه (مفيش دفع حقيقي)
  if p_source not in
     ('club_opening','football_tickets','football_match_cash',
      'football_league_title','football_cup_win_cash','football_sell',
      'football_transfer_sell') then
    raise exception 'football_cash_earn: مصدر مش معروف: %', p_source;
  end if;

  perform public.football_cash_opening();

  insert into public.football_cash_ledger (user_id, source, amount, ref_id, metadata)
  values (v_uid, p_source, p_amount, p_ref, coalesce(p_metadata, '{}'::jsonb))
  on conflict do nothing;

  if found then
    return p_amount;
  end if;
  return 0;
end;
$$;

-- الصرف — security definer داخلية بس. 🔒 قفل محفظة الجنيه (for update)
-- ضد الشرا المزدوج + فحص الرصيد. بترجّع الرصيد بعد الخصم أو بترمي.
create or replace function public.football_cash_spend(
  p_source   text,
  p_amount   bigint,
  p_ref      text,
  p_metadata jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_balance bigint;
begin
  if v_uid is null then
    raise exception 'football_cash_spend: لازم تكون داخل بحسابك';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'football_cash_spend: المبلغ لازم موجب (جنيه)';
  end if;

  perform public.football_cash_opening();

  insert into public.football_cash_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  -- 🔒 نفس قفل الشرا المزدوج في db/shop.sql و db/137
  perform 1 from public.football_cash_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0) into v_balance
    from public.football_cash_ledger where user_id = v_uid;

  if v_balance < p_amount then
    raise exception 'football_cash_spend: خزينة النادي مش كفاية (معاك % ومحتاج %)', v_balance, p_amount;
  end if;

  insert into public.football_cash_ledger (user_id, source, amount, ref_id, metadata)
  values (v_uid, p_source, -p_amount, p_ref, coalesce(p_metadata, '{}'::jsonb));

  return v_balance - p_amount;
end;
$$;

-- الرصيد — definer موثّق: عشان يزرع opening لصاحب النادي في أول نداء
-- (قراءة لوحدها كانت هتعمل بـ invoker، لكن الزرع محتاج صلاحية كتابة).
-- الفلترة بـ auth.uid() مكتوبة بالإيد جوه الدالة.
create or replace function public.football_cash_balance()
returns bigint
language plpgsql
volatile
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'football_cash_balance: لازم تكون داخل بحسابك';
  end if;
  perform public.football_cash_opening();
  return coalesce((
    select sum(amount) from public.football_cash_ledger where user_id = v_uid
  ), 0);
end;
$$;

-- ----------------------------------------------------------------------------
-- ٤) تحويل القيم الموجودة — migration واحدة (update) لكل جدول
-- ----------------------------------------------------------------------------

-- قيمة اللاعبين الموجودين
alter table public.football_players add column if not exists value_egp bigint;
update public.football_players
   set value_egp = public.football_egp_value(rarity, overall);

-- قيمة لاعبي العالم (Pool الفاوضات) — بنفس معاملات العمر/الـ Potential
alter table public.football_world_players add column if not exists value_egp bigint;
update public.football_world_players w
   set value_egp = round(
     public.football_egp_value(w.rarity, w.overall)
     * (case when w.age <= 21 then 1.15 when w.age <= 25 then 1.05
             when w.age <= 29 then 0.95 else 0.80 end)
     * (0.90 + (least(99, w.overall + greatest(0, w.potential - w.overall)) - w.overall) * 0.03)
   / 100000) * 100000;

-- سعر المعروضات: مفتوح ← بنسبة المطلوب للقيمة؛ قديم من غير لاعب ← تحويل تقريبي
-- (٥٠ ألف ج لكل كوين — متوسط موثّق للاسترجاع التاريخي بس، مش للعرض الحي)
alter table public.football_transfer_listings add column if not exists ask_price_egp bigint;
update public.football_transfer_listings l
   set ask_price_egp = round(p.value_egp * (l.ask_price::numeric / greatest(1, p.value)))
  from public.football_players p
 where p.id = l.player_id;
update public.football_transfer_listings
   set ask_price_egp = round(ask_price * 50000.0)::bigint
 where ask_price_egp is null;

-- قوائم السوق السريع: القيمة الوسطية للندرة (الجديد بيضرب ±١٥٪ في refresh)
alter table public.football_market add column if not exists price_egp bigint;
update public.football_market
   set price_egp = round(public.football_egp_value(rarity, overall) / 100000) * 100000
 where price_egp is null;

-- ----------------------------------------------------------------------------
-- ٥) football_market_buy — الشرا بالكوينز اتقفل (النقطة الوحيدة في الدالة)
-- ----------------------------------------------------------------------------
create or replace function public.football_market_buy(p_market_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  -- 💵 db/151: اقتصاد كرة القدم بقى بالجنيه المصري (عملة داخل اللعبة) —
  -- مسار الكوينز اتقفل. الشرا عبر football_market_buy_cash بس.
  raise exception 'football_market_buy: شرا الكوينز اتقفل — السوق السريع بيشتغل بالجنيه المصري (football_market_buy_cash)';
end;
$$;


-- ============================================================================
-- ٧) إعادة تعريف دوال db/137 — نسخة حية (pg_get_functiondef) + نقطة تعديل 💵
-- ============================================================================

CREATE OR REPLACE FUNCTION public.football_spawn_player(p_club_id uuid, p_rarity text, p_position text, p_slot text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid        uuid;
  v_band       int[] := public.football_rarity_band(p_rarity);
  v_overall    int;
  v_pot_gap    int;
  v_first      text[] := array['آدم','كريم','يوسف','ليو','عمر','زياد','مارك','نور','سيف','مازن','حسن','طه','آسر','رامي','عادل','فريد','بدر','كيفن','دييجو','لوكاس'];
  v_last       text[] := array['ستيرلينغ','بلايز','ستورم','فانتوم','تيتان','كيبر','فالكون','وولف','آرو','برايم','شادو','نيكسون','فولت','كرونوس','دراكس','سيفير','هارت','بليد'];
  v_nation     text[] := array['مصر','المغرب','السعودية','الجزائر','البرازيل','فرنسا','إسبانيا','إنجلترا','اليابان','نيجيريا','البرتغال','ألمانيا'];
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

  insert into public.football_players
    (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, value_egp, salary, squad_slot)
  values (
    p_club_id,
    v_first[1 + floor(random() * array_length(v_first, 1))::int] || ' ' ||
      v_last[1 + floor(random() * array_length(v_last, 1))::int],
    p_position,
    18 + floor(random() * 15)::int,
    case when random() < 0.75 then 'right' else 'left' end,
    p_rarity,
    v_overall,
    v_attrs,
    least(99, v_overall + v_pot_gap),
    v_base,
    public.football_egp_value(p_rarity, v_overall),
    greatest(2, ceil(v_base / 50.0)::int),
    p_slot
  )
  returning id into v_pid;

  return v_pid;
end;
$function$;


CREATE OR REPLACE FUNCTION public.football_market_refresh()
 RETURNS SETOF football_market
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid      uuid := auth.uid();
  v_club     uuid;
  v_fresh    int;
  v_need     int;
  v_i        int;
  v_roll     numeric;
  v_rarity   text;
  v_p        public.football_players%rowtype;
  v_positions text[] := array['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
begin
  if v_uid is null then
    raise exception 'football_market_refresh: لازم تكون داخل بحسابك';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_market_refresh: معكش نادي';
  end if;

  delete from public.football_market
   where user_id = v_uid and expires_at < now();

  select count(*) into v_fresh from public.football_market where user_id = v_uid;
  v_need := 12 - v_fresh;

  -- التوليد: نعمل اللاعب مؤقتًا في الفريق ثم ننقله للسوق (بنفس مولّد البطاقات)
  for v_i in 1..v_need loop
    v_roll := random();
    v_rarity := case
      when v_roll < 0.40 then 'common'
      when v_roll < 0.70 then 'uncommon'
      when v_roll < 0.88 then 'rare'
      when v_roll < 0.97 then 'epic'
      else 'legendary'
    end;
    perform public.football_spawn_player(v_club, v_rarity,
      v_positions[1 + floor(random() * array_length(v_positions, 1))::int]);
  end loop;

  -- نقل أحدث اللاعبين غير الموزعين من الفريق للسوق
  for v_p in
    select p.* from public.football_players p
     where p.club_id = v_club and p.squad_slot is null
     order by p.created_at desc, p.id
     limit v_need
  loop
    insert into public.football_market
      (user_id, name, position, age, foot, rarity, overall, attrs, potential, price, price_egp, salary, expires_at)
    values
      (v_uid, v_p.name, v_p.position, v_p.age, v_p.foot, v_p.rarity, v_p.overall, v_p.attrs, v_p.potential,
       greatest(10, round(public.football_rarity_price(v_p.rarity) * (0.85 + random() * 0.3) / 10) * 10),
       greatest(1000000, round(public.football_egp_value(v_p.rarity, v_p.overall) * (0.85 + random() * 0.3) / 100000) * 100000),
       v_p.salary,
       now() + interval '30 minutes');
    delete from public.football_players where id = v_p.id;
  end loop;

  return query select * from public.football_market
   where user_id = v_uid and expires_at >= now()
   order by overall desc;
end;
$function$;


CREATE OR REPLACE FUNCTION public.football_market_sell(p_player_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid    uuid := auth.uid();
  v_p      public.football_players%rowtype;
  v_total  int;
  v_gks    int;
  v_refund int;
begin
  if v_uid is null then
    raise exception 'football_market_sell: لازم تكون داخل بحسابك';
  end if;

  select p.* into v_p
    from public.football_players p
    join public.football_clubs c on c.id = p.club_id
   where p.id = p_player_id and c.user_id = v_uid;
  if not found then
    raise exception 'football_market_sell: اللاعب مش عندك';
  end if;

  select count(*), count(*) filter (where position = 'GK')
    into v_total, v_gks
    from public.football_players pl
    join public.football_clubs c on c.id = pl.club_id
   where c.user_id = v_uid;

  if v_total <= 14 then
    raise exception 'football_market_sell: الفريق لازم يفضل ١٤ لاعبًا على الأقل';
  end if;
  if v_p.position = 'GK' and v_gks <= 2 then
    raise exception 'football_market_sell: لازم يفضل معاك حارسين على الأقل';
  end if;

  -- ═══ 💵 db/151 — نقطة التعديل الوحيدة: البيع بالجنيه المصري (نص القيمة) ═══
  -- الجنيه عملة كرة القدم داخل اللعبة (مش فلوس حقيقية) — الكوينز مش بتتحرك هنا.
  v_refund := greatest(500000, round(coalesce(v_p.value_egp, public.football_egp_value(v_p.rarity, v_p.overall)) / 2.0))::int;

  perform public.football_cash_earn('football_sell', v_refund::bigint, v_p.id::text,
          jsonb_build_object('player', v_p.name, 'rarity', v_p.rarity, 'value_egp', v_p.value_egp));

  delete from public.football_players where id = v_p.id;

  return v_refund;
end;
$function$;


-- ============================================================================
-- ٨) شرا السوق السريع بالجنيه — football_market_buy_cash (جديدة)
-- ============================================================================

create or replace function public.football_market_buy_cash(p_market_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_m       public.football_market%rowtype;
  v_price   bigint;
begin
  if v_uid is null then
    raise exception 'football_market_buy_cash: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_market_buy_cash: الزائر مايشتريش — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_market_buy_cash: معكش نادي';
  end if;

  select * into v_m from public.football_market
   where id = p_market_id and user_id = v_uid and expires_at >= now();
  if not found then
    raise exception 'football_market_buy_cash: القائمة مش متاحة (خلصت صلاحيتها؟)';
  end if;

  -- 💵 القيمة من السيرفر: price_egp (fallback للمعادلة لو العمود فاضي)
  v_price := coalesce(v_m.price_egp, public.football_egp_value(v_m.rarity, v_m.overall));

  -- 🔒 قفل محفظة الجنيه + فحص الرصيد + الخصم — معاملة واحدة (db/151)
  perform public.football_cash_spend('football_buy_cash', v_price, p_market_id::text,
      jsonb_build_object('player', v_m.name, 'rarity', v_m.rarity,
                         'overall', v_m.overall, 'price_egp', v_price));

  -- اللاعب ينتقل للفريق — squad_slot null زي db/137، والقيمة الجنيه
  insert into public.football_players
    (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, value_egp, salary, squad_slot)
  values
    (v_club, v_m.name, v_m.position, v_m.age, v_m.foot, v_m.rarity, v_m.overall,
     v_m.attrs, v_m.potential,
     public.football_rarity_price(v_m.rarity),
     public.football_egp_value(v_m.rarity, v_m.overall),
     v_m.salary, null);

  delete from public.football_market where id = p_market_id;

  return coalesce((
    select sum(amount) from public.football_cash_ledger where user_id = v_uid
  ), 0);
end;
$$;

-- ============================================================================
-- ٩) إعادة تعريف دوال الفاوضات (db/148) — نسخة حية + نقطة تعديل 💵
-- ============================================================================

CREATE OR REPLACE FUNCTION public.football_transfer_pool(p_refresh boolean DEFAULT false)
 RETURNS SETOF football_world_players
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  v_value_egp bigint;
  v_key    text;
  v_base   int;
  v_attrs  jsonb;
  v_pos    text;
  v_first  text[] := array['آدم','كريم','يوسف','ليو','عمر','زياد','مارك','نور','سيف','مازن','حسن','طه','آسر','رامي','عادل','فريد','بدر','كيفن','دييجو','لوكاس'];
  v_last   text[] := array['ستيرلينغ','بلايز','ستورم','فانتوم','تيتان','كيبر','فالكون','وولف','آرو','برايم','شادو','نيكسون','فولت','كرونوس','دراكس','سيفير','هارت','بليد'];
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

    -- ═══ 💵 db/151 — نقطة التعديل الوحيدة: القيمة بالجنيه المصري ═══
    -- نفس معاملات العمر والـ Potential بتاعة القيمة بالكوينز، على معادلة الجنيه.
    v_value_egp := round(
      public.football_egp_value(v_rarity, v_overall)
      * (case
           when v_age <= 21 then 1.15
           when v_age <= 25 then 1.05
           when v_age <= 29 then 0.95
           else 0.80 end)
      * (0.90 + (least(99, v_overall + v_pot_gap) - v_overall) * 0.03)
    / 100000) * 100000;

    insert into public.football_world_players
      (user_id, name, position, age, foot, rarity, overall, potential, attrs, value, value_egp, world_club_name)
    values (
      v_uid,
      v_first[1 + floor(random() * array_length(v_first, 1))::int] || ' ' ||
        v_last[1 + floor(random() * array_length(v_last, 1))::int],
      v_pos,
      v_age,
      case when random() < 0.75 then 'right' else 'left' end,
      v_rarity, v_overall, least(99, v_overall + v_pot_gap),
      v_attrs, v_value, v_value_egp,
      v_clubs[1 + floor(random() * array_length(v_clubs, 1))::int]
    );
  end loop;

  return query
    select * from public.football_world_players
     where user_id = v_uid
     order by overall desc;
end;
$function$;


CREATE OR REPLACE FUNCTION public.football_transfer_negotiate(p_world_player_id uuid, p_offer integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_p       public.football_world_players%rowtype;
  v_failed  int;
  v_counter int;
  v_balance bigint;
  v_value_egp bigint;
  v_pid     uuid;
begin
  if v_uid is null then
    raise exception 'football_transfer_negotiate: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_transfer_negotiate: الزائر مايفاوضش — سجّل حساب';
  end if;
  -- 💵 db/151: حدود العرض بالجنيه المصري (١ .. ٥٠٠ مليون ج)
  if p_offer is null or p_offer < 1 or p_offer > 500000000 then
    raise exception 'football_transfer_negotiate: العرض لازم بين ١ و٥٠٠ مليون جنيه';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_transfer_negotiate: معكش نادي';
  end if;

  select * into v_p from public.football_world_players
   where id = p_world_player_id and user_id = v_uid;
  if not found then
    raise exception 'football_transfer_negotiate: اللاعب مش في الـ Pool (اتبايع أو اتقفل؟)';
  end if;

  -- 💵 db/151: القيمة الفعّالة بالجنيه المصري (fallback للمعادلة لو العمود فاضي)
  v_value_egp := coalesce(v_p.value_egp, public.football_egp_value(v_p.rarity, v_p.overall));

  -- سقف الفاوضات الفاشلة (مضادات + رفض) على نفس اللاعب: ٣ بس
  select count(*) into v_failed
    from public.football_transfer_bids
   where world_player_id = p_world_player_id
     and user_id = v_uid
     and status in ('countered','rejected');
  if v_failed >= 3 then
    raise exception 'football_transfer_negotiate: سقف الفاوضات — ٣ فاوضات فاشلة على نفس اللاعب';
  end if;

  -- ═══ قبول فوري: الشرا بنفس معاملة football_market_buy في db/137 ═══
  if p_offer >= v_value_egp then
    -- ═══ 💵 db/151 — نقطة التعديل الوحيدة: الخصم من خزينة الجنيه المصري ═══
    -- 🔒 قفل محفظة الجنيه + فحص الرصيد جوه football_cash_spend (نفس فلسفة db/137)
    v_balance := public.football_cash_spend('football_transfer_buy', p_offer, p_world_player_id::text,
        jsonb_build_object('player', v_p.name, 'rarity', v_p.rarity,
                           'overall', v_p.overall, 'from_club', v_p.world_club_name));

    -- إضافة اللاعب لفريقك — نفس أسلوب إضافة لاعب السوق في db/137 (squad_slot null)
    insert into public.football_players
      (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, value_egp, salary, squad_slot)
    values
      (v_club, v_p.name, v_p.position, v_p.age, v_p.foot, v_p.rarity, v_p.overall,
       v_p.attrs, v_p.potential, v_p.value, v_value_egp,
       greatest(2, ceil(v_p.value / 50.0)::int), null)
    returning id into v_pid;

    insert into public.football_transfer_bids
      (user_id, world_player_id, bidder, amount, status, expires_at)
    values
      (v_uid, p_world_player_id, 'user', p_offer, 'accepted', now() + interval '48 hours');

    delete from public.football_world_players where id = p_world_player_id;

    return jsonb_build_object('status', 'accepted', 'player_id', v_pid,
                              'paid', p_offer, 'balance', v_balance);
  end if;

  -- ═══ سعر مضاد: ٠.٨٥ × القيمة فما فوق — مضاد = القيمة + عشوائي صغير ═══
  if p_offer >= ceil(v_p.value * 0.85) then
    v_counter := round(v_value_egp * (1.02 + random() * 0.06))::int;

    insert into public.football_transfer_bids
      (user_id, world_player_id, bidder, amount, status, counter_amount, expires_at)
    values
      (v_uid, p_world_player_id, 'user', p_offer, 'countered', v_counter,
       now() + interval '24 hours');

    return jsonb_build_object('status', 'countered', 'counter', v_counter,
                              'value', v_value_egp);
  end if;

  -- ═══ رفض: البايع زعل — اللاعب يختفي من الـ Pool ═══
  insert into public.football_transfer_bids
    (user_id, world_player_id, bidder, amount, status, expires_at)
  values
    (v_uid, p_world_player_id, 'user', p_offer, 'rejected', now() + interval '48 hours');

  delete from public.football_world_players where id = p_world_player_id;

  return jsonb_build_object('status', 'rejected');
end;
$function$;


CREATE OR REPLACE FUNCTION public.football_transfer_list_own(p_player_id uuid, p_ask integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_p    public.football_players%rowtype;
  v_min  int;
  v_max  int;
  v_value_egp bigint;
  v_list uuid;
begin
  if v_uid is null then
    raise exception 'football_transfer_list_own: لازم تكون داخل بحسابك';
  end if;
  -- 💵 db/151: حدود السعر بالجنيه المصري (١ .. ٥٠٠ مليون ج)
  if p_ask is null or p_ask < 1 or p_ask > 500000000 then
    raise exception 'football_transfer_list_own: السعر المطلوب غير صالح (بالجنيه — حتى ٥٠٠ مليون)';
  end if;

  select p.* into v_p
    from public.football_players p
    join public.football_clubs c on c.id = p.club_id
   where p.id = p_player_id and c.user_id = v_uid;
  if not found then
    raise exception 'football_transfer_list_own: اللاعب مش عندك';
  end if;

  -- 💵 db/151: القيمة الفعّالة بالجنيه المصري
  v_value_egp := coalesce(v_p.value_egp, public.football_egp_value(v_p.rarity, v_p.overall));

  if exists (
    select 1 from public.football_transfer_listings
     where player_id = p_player_id and status = 'open' and expires_at >= now()
  ) then
    raise exception 'football_transfer_list_own: اللاعب معروض بالفعل';
  end if;

  v_min := greatest(500000, ceil(v_value_egp * 0.6)::int);
  v_max := v_value_egp * 3;
  if p_ask < v_min or p_ask > v_max then
    raise exception 'football_transfer_list_own: السعر لازم بين % و % (٠.٦–٣ × القيمة)', v_min, v_max;
  end if;

  -- لاعب معروض مينفعش يلعب — تفضيله من التشكيلة على السيرفر
  update public.football_players set squad_slot = null where id = p_player_id;

  -- 💵 db/151: ask_price_egp هو السعر المعتمد؛ ask_price عمود قديم بيتكتب
  -- بنفس القيمة (الجنيه) عشان الـ NOT NULL القديم يفضل شغال.
  insert into public.football_transfer_listings
    (user_id, player_id, ask_price, ask_price_egp, status, expires_at)
  values
    (v_uid, p_player_id, p_ask, p_ask, 'open', now() + interval '48 hours')
  returning id into v_list;

  return jsonb_build_object('listing_id', v_list, 'ask', p_ask,
                            'min', v_min, 'max', v_max);
end;
$function$;


CREATE OR REPLACE FUNCTION public.football_transfer_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid      uuid := auth.uid();
  v_created  int := 0;
  v_rec      record;
  v_ratio    numeric;
  v_chance   numeric;
  v_amount   int;
begin
  if v_uid is null then
    raise exception 'football_transfer_tick: لازم تكون داخل بحسابك';
  end if;

  -- المعروضات المنتهية → cancelled (اللاعب بيفضل احتياطي — رجّعه من صفحة التشكيلة)
  update public.football_transfer_listings
     set status = 'cancelled'
   where user_id = v_uid and status = 'open' and expires_at < now();

  -- عروض AI منتهية من غير رد → مرفوضة
  update public.football_transfer_bids
     set status = 'rejected'
   where user_id = v_uid and bidder = 'ai' and status = 'pending' and expires_at < now();

  -- ٠–٢ عرض AI: احتمال أعلى للسعر العقلاني (قريب من القيمة الحقيقية)
  for v_rec in
    -- 💵 db/151: القيم بالجنيه المصري (مع fallback للمعادلة)
    select l.id as listing_id, l.ask_price_egp,
           coalesce(p.value_egp, public.football_egp_value(p.rarity, p.overall)) as value_egp, p.name
      from public.football_transfer_listings l
      join public.football_players p on p.id = l.player_id
     where l.user_id = v_uid and l.status = 'open' and l.expires_at >= now()
       and not exists (
         select 1 from public.football_transfer_bids b
          where b.listing_id = l.id and b.status = 'pending'
       )
  loop
    exit when v_created >= 2; -- سقف ٢ عرض لكل tick

    v_ratio  := v_rec.ask_price_egp::numeric / greatest(1, v_rec.value_egp);
    -- قريب من القيمة (ratio ≈ ١) → احتمال لحد ٦٥٪؛ بعيد → بيهبط لـ ٥٪
    v_chance := greatest(0.05, least(0.65, 0.65 - abs(1 - v_ratio) * 1.3));

    if random() < v_chance then
      -- عرض الـ AI: ٧٢٪–٩٥٪ من السعر المطلوب (بتفاوض دايمًا تحت المطلوب)
      v_amount := greatest(100000, round(v_rec.ask_price_egp * (0.72 + random() * 0.23))::int);

      insert into public.football_transfer_bids
        (user_id, listing_id, bidder, amount, status, expires_at)
      values
        (v_uid, v_rec.listing_id, 'ai', v_amount, 'pending', now() + interval '1 hour');

      v_created := v_created + 1;
    end if;
  end loop;

  return v_created;
end;
$function$;


CREATE OR REPLACE FUNCTION public.football_transfer_respond(p_bid_id uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid    uuid := auth.uid();
  v_bid    public.football_transfer_bids%rowtype;
  v_list   public.football_transfer_listings%rowtype;
  v_p      public.football_players%rowtype;
  v_total  int;
  v_gks    int;
  v_balance bigint;
begin
  if v_uid is null then
    raise exception 'football_transfer_respond: لازم تكون داخل بحسابك';
  end if;

  select * into v_bid from public.football_transfer_bids
   where id = p_bid_id and user_id = v_uid and bidder = 'ai';
  if not found then
    raise exception 'football_transfer_respond: العرض مش موجود';
  end if;
  if v_bid.status <> 'pending' then
    raise exception 'football_transfer_respond: العرض اتقفل خلاص';
  end if;
  if v_bid.expires_at < now() then
    raise exception 'football_transfer_respond: صلاحية العرض خلصت';
  end if;
  if v_bid.listing_id is null then
    raise exception 'football_transfer_respond: العرض ده مش على معروض';
  end if;

  select * into v_list from public.football_transfer_listings
   where id = v_bid.listing_id and user_id = v_uid and status = 'open' and expires_at >= now();
  if not found then
    raise exception 'football_transfer_respond: المعروض مش متاح';
  end if;

  if not p_accept then
    update public.football_transfer_bids set status = 'rejected' where id = p_bid_id;
    return jsonb_build_object('status', 'rejected');
  end if;

  select p.* into v_p from public.football_players p
   where p.id = v_list.player_id;
  if not found then
    raise exception 'football_transfer_respond: اللاعب مش موجود في فريقك';
  end if;

  -- نفس حمايات البيع المباشر في db/137: الفريق ماينزلش تحت ١٤ لاعبًا أو حارسين
  select count(*), count(*) filter (where position = 'GK')
    into v_total, v_gks
    from public.football_players pl
    join public.football_clubs c on c.id = pl.club_id
   where c.user_id = v_uid;
  if v_total <= 14 then
    raise exception 'football_transfer_respond: الفريق لازم يفضل ١٤ لاعبًا على الأقل';
  end if;
  if v_p.position = 'GK' and v_gks <= 2 then
    raise exception 'football_transfer_respond: لازم يفضل معاك حارسين على الأقل';
  end if;

  -- ═══ 💵 db/151 — نقطة التعديل الوحيدة: البيع بالجنيه المصري ═══
  -- المبلغ يدخل خزينة الجنيه (football_cash_ledger) مش coin_ledger.
  perform public.football_cash_earn('football_transfer_sell', v_bid.amount::bigint, v_bid.id::text,
          jsonb_build_object('player', v_p.name, 'rarity', v_p.rarity,
                             'overall', v_p.overall, 'ask_price_egp', v_list.ask_price_egp));

  select coalesce(sum(amount), 0) into v_balance
    from public.football_cash_ledger where user_id = v_uid;

  delete from public.football_players where id = v_p.id;

  update public.football_transfer_bids set status = 'accepted' where id = p_bid_id;
  update public.football_transfer_listings set status = 'sold' where id = v_list.id;
  -- باقي العروض المعلّقة على نفس المعروض بتتقفل
  update public.football_transfer_bids set status = 'rejected'
   where listing_id = v_list.id and status = 'pending';

  return jsonb_build_object('status', 'accepted', 'earned', v_bid.amount,
                            'balance', v_balance);
end;
$function$;


-- ============================================================================
-- ١٠) جايزة الماتشات بالجنيه — إعادة تعريف دوال اللعب (db/140 + db/142)
--     نسخة حية (pg_get_functiondef) + نقطة تعديل واحدة: بعد نجاح الفوز
--     جايزة جنيه + إيراد تذاكر عند كل ماتش — الجنيه مالوش سقف يومي.
--     📌 مؤجل: football_cup_play (db/144) و football_season_play (db/147) —
--     جايزة الكأس ٣٠م وبطل الدوري ٥٠م محجوزين كثوابت (رأس الملف) وحقنهم
--     محتاج إعادة تعريف بطولات كاملة — نطاق لاحق موثّق.
-- ============================================================================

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
  v_cash   bigint := 0;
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

  -- ═══ 💵 db/151 — نقطة التعديل الوحيدة عن النسخة الحية (pg_get_functiondef) ═══
  -- الجنيه المصري = عملة كرة القدم داخل اللعبة (مش فلوس حقيقية ولا شرا بالفلوس).
  -- ١) إيراد تذاكر الملعب عند كل ماتش بيتلعب: سعة الملعب × ١٥٠ ج للتذكرة.
  -- ٢) جايزة الفوز: ٢م + (قوة الخصم − ٤٥) × ١٠٠ ألف — مقفولة عند ٥م.
  -- الجنيه مالوش سقف يومي — خارج award_coins/coin_source_rules بالكامل.
  begin
    v_cash := v_cash + public.football_cash_earn('football_tickets',
        public.football_stadium_capacity(
          public.football_facility_level(v_club.id, 'main_stadium'))::bigint * 150,
        v_match::text,
        jsonb_build_object('opponent', v_opp_name));
  exception when others then
    v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
  end;
  if v_my_goals > v_opp_goals then
    begin
      v_cash := v_cash + public.football_cash_earn('football_match_cash',
          least(5000000, 2000000 + greatest(0, v_opp_rating - 45) * 100000),
          v_match::text,
          jsonb_build_object('opponent', v_opp_name, 'opp_rating', v_opp_rating));
    exception when others then
      v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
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
    'events', v_events, 'coins', v_coins, 'cash', v_cash
  );
end;
$function$;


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
  v_cash      bigint := 0;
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

  -- ═══ 💵 db/151 — نقطة التعديل الوحيدة عن النسخة الحية (pg_get_functiondef) ═══
  -- الجنيه المصري = عملة كرة القدم داخل اللعبة (مش فلوس حقيقية ولا شرا بالفلوس).
  -- ١) إيراد تذاكر الملعب عند كل ماتش بيتلعب: سعة الملعب × ١٥٠ ج للتذكرة.
  -- ٢) جايزة الفوز: ٢م + (قوة الخصم − ٤٥) × ١٠٠ ألف — مقفولة عند ٥م.
  -- الجنيه مالوش سقف يومي — خارج award_coins/coin_source_rules بالكامل.
  begin
    v_cash := v_cash + public.football_cash_earn('football_tickets',
        public.football_stadium_capacity(
          public.football_facility_level(v_club.id, 'main_stadium'))::bigint * 150,
        v_fixture_id::text,
        jsonb_build_object('opponent', v_opp_name));
  exception when others then
    v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
  end;
  if v_my_goals > v_opp_goals then
    begin
      v_cash := v_cash + public.football_cash_earn('football_match_cash',
          least(5000000, 2000000 + greatest(0, v_opp_rating - 45) * 100000),
          v_fixture_id::text,
          jsonb_build_object('opponent', v_opp_name, 'opp_rating', v_opp_rating));
    exception when others then
      v_cash := v_cash + 0; -- الجنيه مش هيعطّل الماتش أبدًا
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
    'events', v_events, 'coins', v_coins, 'cash', v_cash
  );
end;
$function$;




-- ----------------------------------------------------------------------------
-- الصلاحيات
--   - الدوال المعاد تعريفها بتحافظ على منحها القديم (create or replace
--     مش بتغير الصلاحيات) — بنعيد نفس revoke/grant تبعها احتياطًا.
--   - الدوال الداخلية للخزينة (earn/spend/opening): ممنوعة على كل الأدوار.
-- ----------------------------------------------------------------------------
revoke all on function public.football_cash_earn(text, bigint, text, jsonb) from public, anon, authenticated;
revoke all on function public.football_cash_spend(text, bigint, text, jsonb) from public, anon, authenticated;
revoke all on function public.football_cash_opening() from public, anon, authenticated;

revoke all on function public.football_cash_balance() from public;
grant execute on function public.football_cash_balance() to authenticated;

revoke all on function public.football_market_buy_cash(uuid) from public;
grant execute on function public.football_market_buy_cash(uuid) to authenticated;

revoke all on function public.football_egp_value(text, int) from public;
grant execute on function public.football_egp_value(text, int) to authenticated;
revoke all on function public.football_stadium_capacity(int) from public;
grant execute on function public.football_stadium_capacity(int) to authenticated;

revoke all on function public.football_spawn_player(uuid, text, text, text) from public;
grant execute on function public.football_spawn_player(uuid, text, text, text) to authenticated;
revoke all on function public.football_market_refresh() from public;
grant execute on function public.football_market_refresh() to authenticated;
revoke all on function public.football_market_buy(uuid) from public;
grant execute on function public.football_market_buy(uuid) to authenticated;
revoke all on function public.football_market_sell(uuid) from public;
grant execute on function public.football_market_sell(uuid) to authenticated;

revoke all on function public.football_transfer_pool(bool) from public;
grant execute on function public.football_transfer_pool(bool) to authenticated;
revoke all on function public.football_transfer_negotiate(uuid, int) from public;
grant execute on function public.football_transfer_negotiate(uuid, int) to authenticated;
revoke all on function public.football_transfer_list_own(uuid, int) from public;
grant execute on function public.football_transfer_list_own(uuid, int) to authenticated;
revoke all on function public.football_transfer_tick() from public;
grant execute on function public.football_transfer_tick() to authenticated;
revoke all on function public.football_transfer_respond(uuid, bool) from public;
grant execute on function public.football_transfer_respond(uuid, bool) to authenticated;

revoke all on function public.football_match_play() from public;
grant execute on function public.football_match_play() to authenticated;
revoke all on function public.football_league_play() from public;
grant execute on function public.football_league_play() to authenticated;

COMMIT;
