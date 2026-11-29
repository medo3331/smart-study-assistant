-- ============================================================================
-- 148 — TRANSFER MARKET ⚽🤝 (سوق انتقالات بنظام فاوضات — OSM-style)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- الطبقة التانية فوق السوق السريع (db/137): بدل ما تشتري بسعر معلن، بتفاوض
-- أندية العالم الخيالية على لاعبين من «Pool» عالمي (٢٤ لاعب لكل مدير)،
-- وتحط لاعبيك في قائمة البيع وتستقبل عروض من مديرين AI.
--
-- الجداول (كلها RLS مالك-بس بنفس نمط db/140):
--   ١) football_world_players  — pool اللاعبين المتاحين للتعاقد (لكل مدير
--      pool خاصه — القيم محسوبة سيرفر-سايد من rarity/age/potential).
--   ٢) football_transfer_listings — لاعبيك المعروضين للبيع (٤٨ ساعة صلاحية).
--   ٣) football_transfer_bids — فاوضات المستخدم على لاعبي العالم + عروض AI
--      الواردة على لاعبيك المعروضين.
--
-- RPCs (كلها security definer + revoke/grant — الواجهة RPC-only):
--   football_transfer_pool(p_refresh)     — يرجّع/يكمّل الـ ٢٤ لاعب.
--   football_transfer_negotiate(p_id,p_offer) — فاوضة: قبول/مضاد/رفض.
--   football_transfer_list_own(p_id,p_ask)    — عرض لاعب من فريقك للبيع.
--   football_transfer_tick()              — يولّد ٠–٢ عرض AI على معروضاتك.
--   football_transfer_respond(p_bid,p_accept) — قبول/رفض عرض AI.
--
-- 💰 الاقتصاد: نفس عقد db/137 — الخصم/الكسب مباشر في coin_ledger
--    (source 'football_transfer' + source_type 'spend'/'earn') جوه الدوال
--    بالمبلغ الفعلي، مع 🔒 قفل المحفظة (for update) في مسار الشرا. ممنوع
--    award_coins — دي مسارات مبالغ متغيّرة (نفس استثناء db/113 الموثّق).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_world_players — pool لاعبي العالم الخياليين (لكل مدير)
--    الندرة والـ Overall بنفس bands الدالة football_rarity_band في db/137،
--    والقيمة سيرفر-سايد من football_rarity_price × معامل العمر × فجوة الـ Potential.
--    ملاحظة: مفيش FK لجدول النادي — ده pool مستقل مش لاعبين فريق.
-- ----------------------------------------------------------------------------
create table if not exists public.football_world_players (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  name            text not null,
  position        text not null check (position in
    ('GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST')),
  age             int  not null check (age between 17 and 34),
  foot            text not null default 'right' check (foot in ('right','left')),
  rarity          text not null check (rarity in
    ('common','uncommon','rare','epic','legendary','mythic')),
  overall         int  not null check (overall between 40 and 99),
  potential       int  not null default 60 check (potential between 40 and 99),
  attrs           jsonb not null default '{}'::jsonb,
  value           int  not null check (value > 0),
  world_club_name text not null,
  created_at      timestamptz not null default now()
);

create index if not exists football_world_players_user_idx
  on public.football_world_players (user_id, overall desc);

alter table public.football_world_players enable row level security;

drop policy if exists "football_world_players_owner_all" on public.football_world_players;
create policy "football_world_players_owner_all"
  on public.football_world_players
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- ٢) football_transfer_listings — قائمة البيع (٤٨ ساعة)
--    player_id من فريقك — بدون FK عن قصد: لما اللاعب يتباع بيتحذف من
--    football_players (نفس نمط ref_id النصي في coin_ledger — db/shop.sql)
--    والـ listing بيفضل كسجل بـ status 'sold'.
-- ----------------------------------------------------------------------------
create table if not exists public.football_transfer_listings (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  player_id  uuid not null,
  ask_price  int  not null check (ask_price > 0),
  status     text not null default 'open'
             check (status in ('open','sold','cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists football_transfer_listings_user_idx
  on public.football_transfer_listings (user_id, status, expires_at);

alter table public.football_transfer_listings enable row level security;

drop policy if exists "football_transfer_listings_owner_all" on public.football_transfer_listings;
create policy "football_transfer_listings_owner_all"
  on public.football_transfer_listings
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- ٣) football_transfer_bids — الفاوضات والعروض
--    listing_id أو world_player_id (واحد منهم بالظبط)، bidder: 'ai' أو 'user'.
--    counter_amount: السعر المضاد في حالة 'countered'.
-- ----------------------------------------------------------------------------
create table if not exists public.football_transfer_bids (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  listing_id      uuid,
  world_player_id uuid,
  bidder          text not null check (bidder in ('ai','user')),
  amount          int  not null check (amount > 0),
  status          text not null default 'pending'
                  check (status in ('pending','accepted','rejected','countered')),
  counter_amount  int,
  expires_at      timestamptz not null,
  created_at      timestamptz not null default now(),
  -- فاوضة على لاعب العالم أو عرض على معروض — واحد منهم بس
  constraint football_transfer_bids_target_chk
    check (num_nonnulls(listing_id, world_player_id) = 1)
);

create index if not exists football_transfer_bids_listing_idx
  on public.football_transfer_bids (listing_id, status);
create index if not exists football_transfer_bids_world_player_idx
  on public.football_transfer_bids (world_player_id, status);

alter table public.football_transfer_bids enable row level security;

drop policy if exists "football_transfer_bids_owner_all" on public.football_transfer_bids;
create policy "football_transfer_bids_owner_all"
  on public.football_transfer_bids
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- RPC ١ — football_transfer_pool: يرجّع ٢٤ لاعب من عالم كرة القدم الخيالي
--   p_refresh = true: بيستبدل اللي ماتفاوضش عليهم (اللي عليهم فاوضات قايمة
--   بيفضلوا عشان المدير يكمّل فاوضته).
--   القيم كلها من السيرفر: football_rarity_price × معامل العمر × فجوة الـ Potential.
-- ============================================================================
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

    insert into public.football_world_players
      (user_id, name, position, age, foot, rarity, overall, potential, attrs, value, world_club_name)
    values (
      v_uid,
      v_first[1 + floor(random() * array_length(v_first, 1))::int] || ' ' ||
        v_last[1 + floor(random() * array_length(v_last, 1))::int],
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

-- ============================================================================
-- RPC ٢ — football_transfer_negotiate: الفاوضة على لاعب من الـ Pool
--   p_offer >= value          → قبول فوري وشرا (قفل محفظة + خصم coin_ledger).
--   p_offer >= 0.85 × value   → سعر مضاد (value + عشوائي صغير) — تعاود النداء
--                               بـ p_offer الجديد (نفس اللاعب بيفضل في الـ Pool).
--   أقل من كده                → رفض — البايع يزعل واللاعب يختفي من الـ Pool.
--   سقف: ٣ فاوضات فاشلة (مضاد/رفض) على نفس اللاعب.
-- ============================================================================
create or replace function public.football_transfer_negotiate(
  p_world_player_id uuid,
  p_offer int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_p       public.football_world_players%rowtype;
  v_failed  int;
  v_counter int;
  v_balance int;
  v_pid     uuid;
begin
  if v_uid is null then
    raise exception 'football_transfer_negotiate: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_transfer_negotiate: الزائر مايفاوضش — سجّل حساب';
  end if;
  if p_offer is null or p_offer < 1 or p_offer > 10000000 then
    raise exception 'football_transfer_negotiate: العرض لازم بين ١ و١٠ مليون';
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
  if p_offer >= v_p.value then
    insert into public.coin_wallets (user_id) values (v_uid)
      on conflict (user_id) do nothing;
    -- 🔒 قفل المحفظة — نفس قفل الشرا المزدوج في db/shop.sql و db/137
    perform 1 from public.coin_wallets where user_id = v_uid for update;

    select coalesce(sum(amount), 0)::int into v_balance
      from public.coin_ledger where user_id = v_uid;

    if v_balance < p_offer then
      raise exception 'football_transfer_negotiate: الرصيد مش كفاية (معاك % ومحتاج %)', v_balance, p_offer;
    end if;

    insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
    values (v_uid, 'football_transfer', -p_offer, 'spend', p_world_player_id::text,
            jsonb_build_object('player', v_p.name, 'rarity', v_p.rarity,
                               'overall', v_p.overall, 'from_club', v_p.world_club_name));

    -- إضافة اللاعب لفريقك — نفس أسلوب إضافة لاعب السوق في db/137 (squad_slot null)
    insert into public.football_players
      (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, salary, squad_slot)
    values
      (v_club, v_p.name, v_p.position, v_p.age, v_p.foot, v_p.rarity, v_p.overall,
       v_p.attrs, v_p.potential, v_p.value,
       greatest(2, ceil(v_p.value / 50.0)::int), null)
    returning id into v_pid;

    insert into public.football_transfer_bids
      (user_id, world_player_id, bidder, amount, status, expires_at)
    values
      (v_uid, p_world_player_id, 'user', p_offer, 'accepted', now() + interval '48 hours');

    delete from public.football_world_players where id = p_world_player_id;

    return jsonb_build_object('status', 'accepted', 'player_id', v_pid,
                              'paid', p_offer, 'balance', v_balance - p_offer);
  end if;

  -- ═══ سعر مضاد: ٠.٨٥ × القيمة فما فوق — مضاد = القيمة + عشوائي صغير ═══
  if p_offer >= ceil(v_p.value * 0.85) then
    v_counter := round(v_p.value * (1.02 + random() * 0.06))::int;

    insert into public.football_transfer_bids
      (user_id, world_player_id, bidder, amount, status, counter_amount, expires_at)
    values
      (v_uid, p_world_player_id, 'user', p_offer, 'countered', v_counter,
       now() + interval '24 hours');

    return jsonb_build_object('status', 'countered', 'counter', v_counter,
                              'value', v_p.value);
  end if;

  -- ═══ رفض: البايع زعل — اللاعب يختفي من الـ Pool ═══
  insert into public.football_transfer_bids
    (user_id, world_player_id, bidder, amount, status, expires_at)
  values
    (v_uid, p_world_player_id, 'user', p_offer, 'rejected', now() + interval '48 hours');

  delete from public.football_world_players where id = p_world_player_id;

  return jsonb_build_object('status', 'rejected');
end;
$$;

-- ============================================================================
-- RPC ٣ — football_transfer_list_own: عرض لاعب من فريقك للبيع
--   السعر المطلوب: من ٠.٦ × القيمة لـ ٣ × القيمة (حدود السيرفر).
--   اللاعب المعروض بيتفضّل من التشكيلة على السيرفر (squad_slot = null)
--   فمينفعش يلعب وهو معروض.
-- ============================================================================
create or replace function public.football_transfer_list_own(
  p_player_id uuid,
  p_ask int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid  uuid := auth.uid();
  v_p    public.football_players%rowtype;
  v_min  int;
  v_max  int;
  v_list uuid;
begin
  if v_uid is null then
    raise exception 'football_transfer_list_own: لازم تكون داخل بحسابك';
  end if;
  if p_ask is null or p_ask < 1 or p_ask > 30000000 then
    raise exception 'football_transfer_list_own: السعر المطلوب غير صالح';
  end if;

  select p.* into v_p
    from public.football_players p
    join public.football_clubs c on c.id = p.club_id
   where p.id = p_player_id and c.user_id = v_uid;
  if not found then
    raise exception 'football_transfer_list_own: اللاعب مش عندك';
  end if;

  if exists (
    select 1 from public.football_transfer_listings
     where player_id = p_player_id and status = 'open' and expires_at >= now()
  ) then
    raise exception 'football_transfer_list_own: اللاعب معروض بالفعل';
  end if;

  v_min := greatest(10, ceil(v_p.value * 0.6)::int);
  v_max := v_p.value * 3;
  if p_ask < v_min or p_ask > v_max then
    raise exception 'football_transfer_list_own: السعر لازم بين % و % (٠.٦–٣ × القيمة)', v_min, v_max;
  end if;

  -- لاعب معروض مينفعش يلعب — تفضيله من التشكيلة على السيرفر
  update public.football_players set squad_slot = null where id = p_player_id;

  insert into public.football_transfer_listings
    (user_id, player_id, ask_price, status, expires_at)
  values
    (v_uid, p_player_id, p_ask, 'open', now() + interval '48 hours')
  returning id into v_list;

  return jsonb_build_object('listing_id', v_list, 'ask', p_ask,
                            'min', v_min, 'max', v_max);
end;
$$;

-- ============================================================================
-- RPC ٤ — football_transfer_tick: بينادى عند فتح الصفحة
--   ١) بيحوّل المعروضات والفواوض المنتهية لحالتها النهائية.
--   ٢) بيولّد ٠–٢ عرض AI على معروضاتك — احتمال العرض أعلى كل ما كان السعر
--      المطلوب أقرب للقيمة الحقيقية (عقلانية السوق).
--   العروض بتتخزن pending بساعة صلاحية.
-- ============================================================================
create or replace function public.football_transfer_tick()
returns int
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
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
    select l.id as listing_id, l.ask_price, p.value, p.name
      from public.football_transfer_listings l
      join public.football_players p on p.id = l.player_id
     where l.user_id = v_uid and l.status = 'open' and l.expires_at >= now()
       and not exists (
         select 1 from public.football_transfer_bids b
          where b.listing_id = l.id and b.status = 'pending'
       )
  loop
    exit when v_created >= 2; -- سقف ٢ عرض لكل tick

    v_ratio  := v_rec.ask_price::numeric / greatest(1, v_rec.value);
    -- قريب من القيمة (ratio ≈ ١) → احتمال لحد ٦٥٪؛ بعيد → بيهبط لـ ٥٪
    v_chance := greatest(0.05, least(0.65, 0.65 - abs(1 - v_ratio) * 1.3));

    if random() < v_chance then
      -- عرض الـ AI: ٧٢٪–٩٥٪ من السعر المطلوب (بتفاوض دايمًا تحت المطلوب)
      v_amount := greatest(10, round(v_rec.ask_price * (0.72 + random() * 0.23))::int);

      insert into public.football_transfer_bids
        (user_id, listing_id, bidder, amount, status, expires_at)
      values
        (v_uid, v_rec.listing_id, 'ai', v_amount, 'pending', now() + interval '1 hour');

      v_created := v_created + 1;
    end if;
  end loop;

  return v_created;
end;
$$;

-- ============================================================================
-- RPC ٥ — football_transfer_respond: قبول/رفض عرض AI على معروض
--   قبول → اللاعب يخرج من فريقك + كوينز في coin_ledger (source 'football_transfer'
--   earn بالعرض) — بنفس حمايات البيع المباشر في db/137 (١٤ لاعب / حارسين).
-- ============================================================================
create or replace function public.football_transfer_respond(
  p_bid_id uuid,
  p_accept bool
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid    uuid := auth.uid();
  v_bid    public.football_transfer_bids%rowtype;
  v_list   public.football_transfer_listings%rowtype;
  v_p      public.football_players%rowtype;
  v_total  int;
  v_gks    int;
  v_balance int;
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

  -- 💰 الكوينز بتدخل coin_ledger مباشرة (المبالغ المتغيرة — نفس استثناء db/113)
  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_transfer', v_bid.amount, 'earn', v_bid.id::text,
          jsonb_build_object('player', v_p.name, 'rarity', v_p.rarity,
                             'overall', v_p.overall, 'ask_price', v_list.ask_price));

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;

  delete from public.football_players where id = v_p.id;

  update public.football_transfer_bids set status = 'accepted' where id = p_bid_id;
  update public.football_transfer_listings set status = 'sold' where id = v_list.id;
  -- باقي العروض المعلّقة على نفس المعروض بتتقفل
  update public.football_transfer_bids set status = 'rejected'
   where listing_id = v_list.id and status = 'pending';

  return jsonb_build_object('status', 'accepted', 'earned', v_bid.amount,
                            'balance', v_balance);
end;
$$;

-- الصلاحيات: revoke من public + grant لـ authenticated (نفس نمط db/137)
revoke all on function public.football_transfer_pool(bool) from public;
revoke all on function public.football_transfer_negotiate(uuid, int) from public;
revoke all on function public.football_transfer_list_own(uuid, int) from public;
revoke all on function public.football_transfer_tick() from public;
revoke all on function public.football_transfer_respond(uuid, bool) from public;

grant execute on function public.football_transfer_pool(bool) to authenticated;
grant execute on function public.football_transfer_negotiate(uuid, int) to authenticated;
grant execute on function public.football_transfer_list_own(uuid, int) to authenticated;
grant execute on function public.football_transfer_tick() to authenticated;
grant execute on function public.football_transfer_respond(uuid, bool) to authenticated;

COMMIT;
