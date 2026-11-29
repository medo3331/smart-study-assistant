-- ============================================================================
-- 137 — FOOTBALL CORE ⚽ (Magic Football Universe — Phase 1)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- أساس عالم كرة القدم في Magicly — عالم منفصل بالكامل (namespace football_*)
-- لكن مربوط بالاقتصاد الموحد (db/113 + db/shop.sql):
--
-- ١) football_clubs — نادي واحد لكل مستخدم (هوية النادي). RLS مالك-بس.
-- ٢) football_players — بطاقات اللاعبين (ندرة/Overall/سمات/Potential/قيمة/راتب
--    + squad_slot لمكانه في التشكيلة). RLS عبر ملكية النادي.
-- ٣) football_formations — التشكيلات المعتمدة (slots jsonb) — مصدر حقيقة
--    واحد للسيرفر؛ الواجهة عندها نسخة مطابقة في lib/games/football.ts
--    والاختبارات بتضمن التطابق (زي معادلة arcade_level في db/124).
-- ٤) football_market — سوق سريع مولّد سيرفر-سايد لكل مدير بصلاحية انتهاء.
--
-- الدوال كلها security definer — الواجهة ماتبعتش قيم محسوبة خالص:
--   - football_club_create: نادي + تشكيلة بداية (١٦ لاعب Common) — نادي واحد/مستخدم.
--   - football_squad_save: تشكيل + توزيع الـ XI (تحقق مجموعة مركز + لا تكرار).
--   - football_market_refresh / football_market_buy / football_market_sell.
--
-- 💰 اقتصاد: الشراء خصم مباشر في coin_ledger (source 'football_buy') والبيع
--    استرداد بنص القيمة (source 'football_sell') — مبالغهما متغيّرة فبيتكتبوا
--    في السجل مباشرة جوه الدوال، بنفس استثناء الاسترداد الموثّق في db/113
--    (open_box). مفيش أي مصدر كوينز جديد شغّال في P1 — المكافآت (فوز مباراة/
--    موسم) هتتفعل في P4/P5 عبر coin_source_rules بعد معايرة التوازن.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_clubs — النادي
-- ----------------------------------------------------------------------------
create table if not exists public.football_clubs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null unique references public.profiles(id) on delete cascade,
  name           text not null check (char_length(btrim(name)) between 2 and 24),
  short_name     text not null check (char_length(btrim(short_name)) between 2 and 4),
  primary_color  text not null default '#7c3aed'
                 check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  secondary_color text not null default '#f59e0b'
                 check (secondary_color ~ '^#[0-9a-fA-F]{6}$'),
  motto          text not null default '',
  stadium_name   text not null default 'ملعب ماجِك',
  formation      text not null default '4-3-3',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.football_clubs enable row level security;

drop policy if exists "football_clubs_owner_all" on public.football_clubs;
create policy "football_clubs_owner_all"
  on public.football_clubs
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- ٢) football_players — بطاقات اللاعبين
--    attrs jsonb: spd/sho/dri/pas/def/phy (+gk للحراس) — ٤٠..٩٩
--    squad_slot: مفتاح slot في التشكيل (gk, lb, cb1, ...) أو null = احتياطي
-- ----------------------------------------------------------------------------
create table if not exists public.football_players (
  id          uuid primary key default gen_random_uuid(),
  club_id     uuid not null references public.football_clubs(id) on delete cascade,
  name        text not null,
  position    text not null check (position in
    ('GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST')),
  age         int  not null check (age between 16 and 38),
  foot        text not null default 'right' check (foot in ('right','left')),
  rarity      text not null check (rarity in
    ('common','uncommon','rare','epic','legendary','mythic')),
  overall     int  not null check (overall between 40 and 99),
  attrs       jsonb not null default '{}'::jsonb,
  potential   int  not null default 60 check (potential between 40 and 99),
  value       int  not null default 100 check (value > 0),
  salary      int  not null default 2 check (salary >= 0),
  squad_slot  text,
  created_at  timestamptz not null default now()
);

create index if not exists football_players_club_idx
  on public.football_players (club_id);

alter table public.football_players enable row level security;

drop policy if exists "football_players_owner_all" on public.football_players;
create policy "football_players_owner_all"
  on public.football_players
  for all
  using (exists (
    select 1 from public.football_clubs c
     where c.id = football_players.club_id
       and c.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.football_clubs c
     where c.id = football_players.club_id
       and c.user_id = auth.uid()
  ));

-- ----------------------------------------------------------------------------
-- ٣) football_formations — التشكيلات المعتمدة (مصدر الحقيقة للسيرفر)
--    slots: مصفوفة {slot, position} — الواجهة عندها نسخة مطابقة في
--    lib/games/football.ts واختبارات tests/football-core.test.ts بتضمنها.
-- ----------------------------------------------------------------------------
create table if not exists public.football_formations (
  id    text primary key,
  slots jsonb not null
);

alter table public.football_formations enable row level security;

drop policy if exists "football_formations_signed_in_read" on public.football_formations;
create policy "football_formations_signed_in_read"
  on public.football_formations
  for select
  using (auth.uid() is not null);

insert into public.football_formations (id, slots) values
  ('4-3-3',   '[{"slot":"gk","position":"GK"},{"slot":"lb","position":"LB"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"rb","position":"RB"},{"slot":"cm1","position":"CM"},{"slot":"cm2","position":"CM"},{"slot":"cm3","position":"CM"},{"slot":"lw","position":"LW"},{"slot":"st","position":"ST"},{"slot":"rw","position":"RW"}]'),
  ('4-2-3-1', '[{"slot":"gk","position":"GK"},{"slot":"lb","position":"LB"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"rb","position":"RB"},{"slot":"dm1","position":"DM"},{"slot":"dm2","position":"DM"},{"slot":"am","position":"AM"},{"slot":"lw","position":"LW"},{"slot":"rw","position":"RW"},{"slot":"st","position":"ST"}]'),
  ('4-4-2',   '[{"slot":"gk","position":"GK"},{"slot":"lb","position":"LB"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"rb","position":"RB"},{"slot":"lm","position":"LM"},{"slot":"cm1","position":"CM"},{"slot":"cm2","position":"CM"},{"slot":"rm","position":"RM"},{"slot":"st1","position":"ST"},{"slot":"st2","position":"ST"}]'),
  ('3-5-2',   '[{"slot":"gk","position":"GK"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"cb3","position":"CB"},{"slot":"lm","position":"LM"},{"slot":"cm1","position":"CM"},{"slot":"cm2","position":"CM"},{"slot":"cm3","position":"CM"},{"slot":"rm","position":"RM"},{"slot":"st1","position":"ST"},{"slot":"st2","position":"ST"}]'),
  ('4-1-4-1', '[{"slot":"gk","position":"GK"},{"slot":"lb","position":"LB"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"rb","position":"RB"},{"slot":"dm","position":"DM"},{"slot":"lm","position":"LM"},{"slot":"cm1","position":"CM"},{"slot":"cm2","position":"CM"},{"slot":"rm","position":"RM"},{"slot":"st","position":"ST"}]'),
  ('3-4-3',   '[{"slot":"gk","position":"GK"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"cb3","position":"CB"},{"slot":"lm","position":"LM"},{"slot":"cm1","position":"CM"},{"slot":"cm2","position":"CM"},{"slot":"rm","position":"RM"},{"slot":"lw","position":"LW"},{"slot":"st","position":"ST"},{"slot":"rw","position":"RW"}]'),
  ('5-3-2',   '[{"slot":"gk","position":"GK"},{"slot":"lb","position":"LB"},{"slot":"cb1","position":"CB"},{"slot":"cb2","position":"CB"},{"slot":"cb3","position":"CB"},{"slot":"rb","position":"RB"},{"slot":"cm1","position":"CM"},{"slot":"cm2","position":"CM"},{"slot":"cm3","position":"CM"},{"slot":"st1","position":"ST"},{"slot":"st2","position":"ST"}]')
on conflict (id) do update set slots = excluded.slots;

-- ----------------------------------------------------------------------------
-- ٤) football_market — السوق السريع (قوائم مولّدة لكل مدير بتنتهي صلاحيتها)
-- ----------------------------------------------------------------------------
create table if not exists public.football_market (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  name       text not null,
  position   text not null check (position in
    ('GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST')),
  age        int  not null check (age between 16 and 38),
  foot       text not null default 'right' check (foot in ('right','left')),
  rarity     text not null check (rarity in
    ('common','uncommon','rare','epic','legendary','mythic')),
  overall    int  not null check (overall between 40 and 99),
  attrs      jsonb not null default '{}'::jsonb,
  potential  int  not null default 60 check (potential between 40 and 99),
  price      int  not null check (price > 0),
  salary     int  not null default 2 check (salary >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists football_market_user_idx
  on public.football_market (user_id, expires_at);

alter table public.football_market enable row level security;

drop policy if exists "football_market_owner_all" on public.football_market;
create policy "football_market_owner_all"
  on public.football_market
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============================================================================
-- دوال مساعدة — security definer
-- ============================================================================

-- مجموعة المركز — التوافق في التشكيلة: GK لوحده، DEF/MID/ATT مرنة جوه الخط
create or replace function public.football_position_group(p_position text)
returns text
language sql
stable
set search_path = public, pg_catalog
as $$
  select case p_position
    when 'GK' then 'GK'
    when 'CB' then 'DEF' when 'LB' then 'DEF' when 'RB' then 'DEF'
    when 'DM' then 'MID' when 'CM' then 'MID' when 'AM' then 'MID'
              when 'LM' then 'MID' when 'RM' then 'MID'
    else 'ATT'
  end;
$$;

-- سعر الندرة الأساسي — مصدر واحد للسعر (السوق بيتحرك ±٢٠٪ حواليه)
create or replace function public.football_rarity_price(p_rarity text)
returns int
language sql
stable
set search_path = public, pg_catalog
as $$
  select case p_rarity
    when 'common' then 100
    when 'uncommon' then 250
    when 'rare' then 500
    when 'epic' then 1000
    when 'legendary' then 2500
    when 'mythic' then 6000
    else 100
  end;
$$;

-- سقف الـ Overall حسب الندرة + فجوة الـ Potential
create or replace function public.football_rarity_band(p_rarity text)
returns int[]
language sql
stable
set search_path = public, pg_catalog
as $$
  select case p_rarity
    when 'common' then array[45, 59]
    when 'uncommon' then array[60, 69]
    when 'rare' then array[70, 79]
    when 'epic' then array[80, 87]
    when 'legendary' then array[88, 93]
    when 'mythic' then array[94, 97]
    else array[45, 59]
  end;
$$;

-- توليد لاعب وإضافته لنادي — السمات حوالين الـ Overall والمركز الأساسي أعلى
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
    (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, salary, squad_slot)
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
    greatest(2, ceil(v_base / 50.0)::int),
    p_slot
  )
  returning id into v_pid;

  return v_pid;
end;
$$;

-- ----------------------------------------------------------------------------
-- إنشاء النادي + تشكيلة البداية — نادي واحد لكل مستخدم
-- ----------------------------------------------------------------------------
create or replace function public.football_club_create(
  p_name            text,
  p_short_name      text,
  p_primary_color   text default '#7c3aed',
  p_secondary_color text default '#f59e0b',
  p_motto           text default '',
  p_stadium_name    text default 'ملعب ماجِك'
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid    uuid := auth.uid();
  v_club   uuid;
  v_pos    text;
  v_slot   text;
  v_xi     text[] := array['GK','LB','CB','CB','RB','CM','CM','CM','LW','ST','RW'];
  v_slots  text[] := array['gk','lb','cb1','cb2','rb','cm1','cm2','cm3','lw','st','rw'];
  v_bench  text[] := array['GK','CB','CM','ST','AM'];
  v_i      int;
begin
  if v_uid is null then
    raise exception 'football_club_create: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_club_create: الزائر مايقدرش يعمل نادي — سجّل حساب';
  end if;
  if exists (select 1 from public.football_clubs where user_id = v_uid) then
    raise exception 'football_club_create: معاك نادي بالفعل — نادي واحد لكل مدير';
  end if;

  p_name       := btrim(coalesce(p_name, ''));
  p_short_name := btrim(coalesce(p_short_name, ''));
  if char_length(p_name) < 2 or char_length(p_name) > 24 then
    raise exception 'football_club_create: اسم النادي لازم بين ٢ و٢٤ حرف';
  end if;
  if char_length(p_short_name) < 2 or char_length(p_short_name) > 4 then
    raise exception 'football_club_create: الاختصار لازم بين ٢ و٤ حروف';
  end if;

  insert into public.football_clubs
    (user_id, name, short_name, primary_color, secondary_color, motto, stadium_name)
  values
    (v_uid, p_name, p_short_name,
     coalesce(nullif(btrim(p_primary_color), ''), '#7c3aed'),
     coalesce(nullif(btrim(p_secondary_color), ''), '#f59e0b'),
     left(btrim(coalesce(p_motto, '')), 80),
     left(btrim(coalesce(nullif(p_stadium_name, ''), 'ملعب ماجِك')), 40))
  returning id into v_club;

  -- التشكيلة الأساسية على 4-3-3 (١١ أساسي + ٥ احتياطي) — كلهم Common
  for v_i in 1..11 loop
    perform public.football_spawn_player(v_club, 'common', v_xi[v_i], v_slots[v_i]);
  end loop;
  foreach v_pos in array v_bench loop
    perform public.football_spawn_player(v_club, 'common', v_pos, null);
  end loop;

  return v_club;
end;
$$;

-- ----------------------------------------------------------------------------
-- حفظ التشكيلة — تحقق كامل من السيرفر (تشكيل موجود + توافق مراكز + XI مكتمل)
-- p_assignments: jsonb {slot: player_id, ...}
-- ----------------------------------------------------------------------------
create or replace function public.football_squad_save(
  p_formation   text,
  p_assignments jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid      uuid := auth.uid();
  v_club     uuid;
  v_slots    jsonb;
  v_slot     text;
  v_pos      text;
  v_pid      uuid;
  v_seen     uuid[] := array[]::uuid[];
  v_count    int := 0;
begin
  if v_uid is null then
    raise exception 'football_squad_save: لازم تكون داخل بحسابك';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_squad_save: معكش نادي';
  end if;

  select slots into v_slots from public.football_formations where id = p_formation;
  if v_slots is null then
    raise exception 'football_squad_save: تشكيل مش معروف: %', p_formation;
  end if;

  for v_slot, v_pos in
    select s->>'slot', s->>'position' from jsonb_array_elements(v_slots) s
  loop
    v_pid := nullif(btrim(coalesce(p_assignments ->> v_slot, '')), '')::uuid;
    if v_pid is null then
      raise exception 'football_squad_save: الـ slot % فاضي', v_slot;
    end if;
    if v_pid = any(v_seen) then
      raise exception 'football_squad_save: نفس اللاعب في أكتر من مكان';
    end if;
    if not exists (
      select 1 from public.football_players p
       where p.id = v_pid and p.club_id = v_club
         and public.football_position_group(p.position)
             = public.football_position_group(v_pos)
    ) then
      raise exception 'football_squad_save: لاعب مش مناسب لمركز %', v_pos;
    end if;
    v_seen := array_append(v_seen, v_pid);
    v_count := v_count + 1;
  end loop;

  if v_count <> 11 then
    raise exception 'football_squad_save: التشكيلة الأساسية لازم ١١ لاعب (موجود %)', v_count;
  end if;

  update public.football_players set squad_slot = null where club_id = v_club;
  for v_slot, v_pid in
    select s->>'slot', (p_assignments ->> (s->>'slot'))::uuid
      from jsonb_array_elements(v_slots) s
  loop
    update public.football_players set squad_slot = v_slot
     where id = v_pid and club_id = v_club;
  end loop;

  update public.football_clubs
     set formation = p_formation, updated_at = now()
   where id = v_club;

  return jsonb_build_object('formation', p_formation, 'xi', v_count);
end;
$$;

-- ----------------------------------------------------------------------------
-- السوق السريع — توليد قوائم (١٢ قائمة، صلاحية ٣٠ دقيقة، ندرة موزونة)
-- ----------------------------------------------------------------------------
create or replace function public.football_market_refresh()
returns setof public.football_market
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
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
      (user_id, name, position, age, foot, rarity, overall, attrs, potential, price, salary, expires_at)
    values
      (v_uid, v_p.name, v_p.position, v_p.age, v_p.foot, v_p.rarity, v_p.overall, v_p.attrs, v_p.potential,
       greatest(10, round(public.football_rarity_price(v_p.rarity) * (0.85 + random() * 0.3) / 10) * 10),
       v_p.salary,
       now() + interval '30 minutes');
    delete from public.football_players where id = v_p.id;
  end loop;

  return query select * from public.football_market
   where user_id = v_uid and expires_at >= now()
   order by overall desc;
end;
$$;

-- ----------------------------------------------------------------------------
-- شرا لاعب من السوق — قفل المحفظة + فحص الرصيد + خصم + نقل، معاملة واحدة
-- ----------------------------------------------------------------------------
create or replace function public.football_market_buy(p_market_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_m       public.football_market%rowtype;
  v_balance int;
begin
  if v_uid is null then
    raise exception 'football_market_buy: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_market_buy: الزائر مايشتريش — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_market_buy: معكش نادي';
  end if;

  select * into v_m from public.football_market
   where id = p_market_id and user_id = v_uid and expires_at >= now();
  if not found then
    raise exception 'football_market_buy: القائمة مش متاحة (خلصت صلاحيتها؟)';
  end if;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  -- 🔒 نفس قفل الشرا المزدوج في db/shop.sql
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;

  if v_balance < v_m.price then
    raise exception 'football_market_buy: الرصيد مش كفاية (معاك % ومحتاج %)', v_balance, v_m.price;
  end if;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_buy', -v_m.price, 'spend', p_market_id::text,
          jsonb_build_object('player', v_m.name, 'rarity', v_m.rarity, 'overall', v_m.overall));

  insert into public.football_players
    (club_id, name, position, age, foot, rarity, overall, attrs, potential, value, salary, squad_slot)
  values
    (v_club, v_m.name, v_m.position, v_m.age, v_m.foot, v_m.rarity, v_m.overall,
     v_m.attrs, v_m.potential,
     public.football_rarity_price(v_m.rarity), v_m.salary, null);

  delete from public.football_market where id = p_market_id;

  return v_balance - v_m.price;
end;
$$;

-- ----------------------------------------------------------------------------
-- بيع لاعب — استرداد نص القيمة (استثناء المبالغ المتغيرة الموثّق في db/113)
-- الحماية: الفريق ماينزلش تحت ١٤ لاعبًا أو تحت حارسين
-- ----------------------------------------------------------------------------
create or replace function public.football_market_sell(p_player_id uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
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

  v_refund := greatest(10, round(v_p.value / 2.0)::int);

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_sell', v_refund, 'earn', v_p.id::text,
          jsonb_build_object('player', v_p.name, 'rarity', v_p.rarity, 'value', v_p.value));

  delete from public.football_players where id = v_p.id;

  return v_refund;
end;
$$;

-- الصلاحيات: revoke من public + grant لـ authenticated (نفس نمط db/shop.sql)
revoke all on function public.football_position_group(text) from public;
revoke all on function public.football_rarity_price(text) from public;
revoke all on function public.football_rarity_band(text) from public;
revoke all on function public.football_spawn_player(uuid, text, text, text) from public;
revoke all on function public.football_club_create(text, text, text, text, text, text) from public;
revoke all on function public.football_squad_save(text, jsonb) from public;
revoke all on function public.football_market_refresh() from public;
revoke all on function public.football_market_buy(uuid) from public;
revoke all on function public.football_market_sell(uuid) from public;

grant execute on function public.football_position_group(text) to authenticated;
grant execute on function public.football_rarity_price(text) to authenticated;
grant execute on function public.football_rarity_band(text) to authenticated;
grant execute on function public.football_club_create(text, text, text, text, text, text) to authenticated;
grant execute on function public.football_squad_save(text, jsonb) to authenticated;
grant execute on function public.football_market_refresh() to authenticated;
grant execute on function public.football_market_buy(uuid) to authenticated;
grant execute on function public.football_market_sell(uuid) to authenticated;

COMMIT;
