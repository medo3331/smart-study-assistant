-- ============================================================================
-- 143 — FOOTBALL STORE 🏪 (Magic Football Universe — Phase 6)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- متجر هوية النادي + الحزمة الأسطورية — عالم منفصل بالكامل (namespace football_*)
-- مربوط بالاقتصاد الموحد (db/113 + db/shop.sql):
--
-- ١) football_store_items — كتالوج ثابت يملكه السيرفر (السعر مصدره السيرفر).
--    أسماء وتصاميم خيالية بالكامل — مفيش أي محتوى مرخص.
-- ٢) football_club_items — عناصر النادي المملوكة + حالة التلبس. RLS مالك-بس
--    (نفس نمط football_facilities في db/140).
--
-- الدوال كلها security definer:
--   - football_store_list: الكتالوج + purchased/equipped لنادي المستخدم.
--   - football_store_buy: تحقق السعر من football_store_items (السيرفر مصدر
--     السعر) + قفل المحفظة + خصم في coin_ledger (source 'football_store').
--   - football_store_equip: تلبس عنصر مملوك — عنصر واحد متلبس لكل kind
--     (لبس طقم جديد بيشيل القديم من نفس النوع).
--   - football_legend_pack: حزمة الأسطورة — ٥٠٠٠ كوين بتولّد لاعب
--     legendary/mythic (احتمال mythic ١٠٪) بنفس مولّد البطاقات في db/137.
--
-- 💰 اقتصاد: المتجر صرف بس — خصم مباشر في coin_ledger (source_type 'spend')
--    بنفس استثناء المبالغ المتغيرة الموثّق في db/113. مفيش أي لمس لمصادر
--    الكسب في db/113 — مفيش مصدر كوينز جديد هنا.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_store_items — الكتالوج (id نص ثابت زي 'kit_neon')
--    ⚠️ الـ seed لازم يفضل مطابق لـ FOOTBALL_STORE_ITEMS في lib/games/football-store.ts
--    (الاختبارات بتضمن التطابق — زي معادلة formations في db/137)
-- ----------------------------------------------------------------------------
create table if not exists public.football_store_items (
  id        text primary key,
  kind      text not null check (kind in
    ('kit','crest','celebration','ball','banner','stadium_look')),
  label     text not null,
  emoji     text not null,
  rarity    text not null check (rarity in
    ('common','uncommon','rare','epic','legendary','mythic')),
  price     int  not null check (price between 100 and 10000),
  is_active bool not null default true
);

alter table public.football_store_items enable row level security;

drop policy if exists "football_store_items_signed_in_read" on public.football_store_items;
create policy "football_store_items_signed_in_read"
  on public.football_store_items
  for select
  using (auth.uid() is not null);

-- الكتالوج الثابت (١٨ عنصر — أسعار متدرجة ١٥٠..٢٥٠٠)
insert into public.football_store_items (id, kind, label, emoji, rarity, price, is_active) values
  ('kit_stripe',            'kit',           'طقم الخطوط السماوية', '👕', 'common',    150,  true),
  ('crest_star',            'crest',         'شعار النجمة',         '⭐', 'common',    150,  true),
  ('ball_classic',          'ball',          'كرة الكلاسيك',        '⚽', 'common',    200,  true),
  ('kit_neon',              'kit',           'طقم النيون',          '🟢', 'uncommon',  250,  true),
  ('crest_wolf',            'crest',         'شعار الذئب',          '🐺', 'uncommon',  300,  true),
  ('celeb_robot',           'celebration',   'رقصة الروبوت',        '🤖', 'uncommon',  350,  true),
  ('banner_thunder',        'banner',        'راية الرعد',          '⚡', 'uncommon',  400,  true),
  ('crest_falcon',          'crest',         'شعار الصقر',          '🦅', 'rare',      500,  true),
  ('celeb_fireworks',       'celebration',   'احتفال الألعاب النارية', '🎆', 'rare',   600,  true),
  ('banner_magic',          'banner',        'راية ماجِك',          '🪄', 'rare',      700,  true),
  ('stadium_look_flame',    'stadium_look',  'أكاليل اللهب',        '🔥', 'rare',      800,  true),
  ('kit_gold',              'kit',           'طقم الذهب',           '🟡', 'epic',      1000, true),
  ('crest_pharaoh',         'crest',         'شعار الفرعون',        '🏺', 'epic',      1200, true),
  ('ball_gold',             'ball',          'الكرة الذهبية',       '🥇', 'epic',      1500, true),
  ('kit_dragon',            'kit',           'طقم التنين',          '🐉', 'legendary', 2000, true),
  ('celeb_king',            'celebration',   'احتفال الملك',        '👑', 'legendary', 2200, true),
  ('ball_plasma',           'ball',          'كرة البلازما',        '🔮', 'legendary', 2400, true),
  ('stadium_look_aurora',   'stadium_look',  'إضاءة الشفق',         '🌌', 'legendary', 2500, true)
on conflict (id) do update set
  kind = excluded.kind, label = excluded.label, emoji = excluded.emoji,
  rarity = excluded.rarity, price = excluded.price, is_active = excluded.is_active;

-- ----------------------------------------------------------------------------
-- ٢) football_club_items — عناصر النادي المملوكة (unique club+item)
-- ----------------------------------------------------------------------------
create table if not exists public.football_club_items (
  club_id     uuid not null references public.football_clubs(id) on delete cascade,
  item_id     text not null references public.football_store_items(id) on delete cascade,
  equipped    bool not null default false,
  acquired_at timestamptz not null default now(),
  primary key (club_id, item_id)
);

alter table public.football_club_items enable row level security;

drop policy if exists "football_club_items_owner_all" on public.football_club_items;
create policy "football_club_items_owner_all"
  on public.football_club_items
  for all
  using (exists (
    select 1 from public.football_clubs c
     where c.id = football_club_items.club_id
       and c.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.football_clubs c
     where c.id = football_club_items.club_id
       and c.user_id = auth.uid()
  ));

-- ============================================================================
-- الدوال — security definer
-- ============================================================================

-- ----------------------------------------------------------------------------
-- الكتالوج + حالة الملكية والتلبس لنادي المستخدم
-- ----------------------------------------------------------------------------
create or replace function public.football_store_list()
returns table (
  id        text,
  kind      text,
  label     text,
  emoji     text,
  rarity    text,
  price     int,
  purchased bool,
  equipped  bool
)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid  uuid := auth.uid();
  v_club uuid;
begin
  if v_uid is null then
    raise exception 'football_store_list: لازم تكون داخل بحسابك';
  end if;

  -- ⚠️ مؤهل بـ c.id — عمود الإخراج id بيعمل تعارض مع PL/pgSQL variables
  select c.id into v_club from public.football_clubs c where c.user_id = v_uid;

  return query
    select s.id, s.kind, s.label, s.emoji, s.rarity, s.price,
           (v_club is not null and ci.item_id is not null) as purchased,
           coalesce(ci.equipped, false) as equipped
      from public.football_store_items s
      left join public.football_club_items ci
        on ci.item_id = s.id and ci.club_id = v_club
     where s.is_active
     order by s.price asc, s.id;
end;
$$;

-- ----------------------------------------------------------------------------
-- شرا عنصر — السعر من football_store_items (السيرفر مصدر السعر) + قفل المحفظة
-- + خصم في coin_ledger (source 'football_store') — معاملة واحدة
-- ----------------------------------------------------------------------------
create or replace function public.football_store_buy(p_item_id text)
returns int
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_item    public.football_store_items%rowtype;
  v_balance int;
begin
  if v_uid is null then
    raise exception 'football_store_buy: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_store_buy: الزائر مايشتريش — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_store_buy: معكش نادي';
  end if;

  select * into v_item from public.football_store_items
   where id = btrim(p_item_id) and is_active;
  if not found then
    raise exception 'football_store_buy: العنصر مش موجود في المتجر';
  end if;

  if exists (
    select 1 from public.football_club_items
     where club_id = v_club and item_id = v_item.id
  ) then
    raise exception 'football_store_buy: اشتريت % قبل كده', v_item.label;
  end if;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  -- 🔒 نفس قفل الشرا المزدوج في db/shop.sql
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;

  if v_balance < v_item.price then
    raise exception 'football_store_buy: الرصيد مش كفاية (معاك % ومحتاج %)', v_balance, v_item.price;
  end if;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_store', -v_item.price, 'spend', v_item.id,
          jsonb_build_object('item', v_item.label, 'kind', v_item.kind, 'rarity', v_item.rarity));

  insert into public.football_club_items (club_id, item_id, equipped)
  values (v_club, v_item.id, false);

  return v_balance - v_item.price;
end;
$$;

-- ----------------------------------------------------------------------------
-- تلبس عنصر مملوك — عنصر واحد متلبس لكل kind (اللبس الجديد بيشيل القديم)
-- ----------------------------------------------------------------------------
create or replace function public.football_store_equip(p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid  uuid := auth.uid();
  v_club uuid;
  v_kind text;
begin
  if v_uid is null then
    raise exception 'football_store_equip: لازم تكون داخل بحسابك';
  end if;

  select c.id, s.kind into v_club, v_kind
    from public.football_club_items ci
    join public.football_clubs c on c.id = ci.club_id
    join public.football_store_items s on s.id = ci.item_id
   where c.user_id = v_uid and ci.item_id = btrim(p_item_id);
  if v_club is null then
    raise exception 'football_store_equip: العنصر مش مملوك لناديك — اشتريه الأول';
  end if;

  -- شيل التلبس القديم من نفس النوع
  update public.football_club_items ci
     set equipped = false
   where ci.club_id = v_club and ci.equipped
     and ci.item_id in (
       select s2.id from public.football_store_items s2
        where s2.kind = v_kind
     );

  update public.football_club_items
     set equipped = true
   where club_id = v_club and item_id = btrim(p_item_id);

  return jsonb_build_object('item_id', btrim(p_item_id), 'kind', v_kind, 'equipped', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- حزمة الأسطورة — ٥٠٠٠ كوين بتولّد لاعب legendary/mythic (احتمال mythic ١٠٪)
-- بنفس مولّد البطاقات football_spawn_player في db/137 — الخصم source 'football_legend'
-- ----------------------------------------------------------------------------
create or replace function public.football_legend_pack()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid      uuid := auth.uid();
  v_club     uuid;
  v_cost     constant int := 5000;
  v_balance  int;
  v_rarity   text;
  v_pid      uuid;
  v_p        public.football_players%rowtype;
  v_positions text[] := array['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
begin
  if v_uid is null then
    raise exception 'football_legend_pack: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_legend_pack: الزائر مايشتريش — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_legend_pack: معكش نادي';
  end if;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_legend_pack: الرصيد مش كفاية (معاك % والحزمة %)', v_balance, v_cost;
  end if;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_legend', -v_cost, 'spend', 'legend_pack',
          jsonb_build_object('pack', 'legend'));

  v_rarity := case when random() < 0.10 then 'mythic' else 'legendary' end;
  v_pid := public.football_spawn_player(
    v_club, v_rarity,
    v_positions[1 + floor(random() * array_length(v_positions, 1))::int]
  );

  select * into v_p from public.football_players where id = v_pid;

  return jsonb_build_object(
    'player', v_p.name, 'position', v_p.position, 'rarity', v_p.rarity,
    'overall', v_p.overall, 'balance', v_balance - v_cost
  );
end;
$$;

-- الصلاحيات: revoke من public + grant لـ authenticated (نفس نمط db/137 و db/140)
revoke all on function public.football_store_list() from public;
revoke all on function public.football_store_buy(text) from public;
revoke all on function public.football_store_equip(text) from public;
revoke all on function public.football_legend_pack() from public;

grant execute on function public.football_store_list() to authenticated;
grant execute on function public.football_store_buy(text) to authenticated;
grant execute on function public.football_store_equip(text) to authenticated;
grant execute on function public.football_legend_pack() to authenticated;

COMMIT;
