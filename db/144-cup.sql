-- ============================================================================
-- 144 — MAGIC CUP 🏆 (Magic Football Universe — Phase 5: خروج المغلوب)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- بطولة كأس ٨ فرق (خروج المغلوب): ربع النهائي → نصف النهائي → النهائي.
--
-- التصميم:
--   ١) football_cups / football_cup_entries / football_cup_matches — القراءة
--      والكتابة كلها عبر RPCs security definer. RLS مفعّل بدون أي سياسات
--      (deny-all) + سحب صلاحيات الجداول من anon/authenticated — القراءة
--      العامة بتمر عبر الدوال (أبسط وأضمن من سياسات مفتوحة).
--   ٢) فرق الـ AI: مالهاش صفوف في football_clubs (user_id there is NOT NULL
--      unique) — فبنخزنها في football_cup_entries بـ club_id = null +
--      ai_name ثابت + ai_rating قريب من قوة أعضاء البطولة.
--   ٣) الشجرة بتبني كاملة أول ما الأماكن تمتلي (٤ ربع + ٢ نصف + نهائي) بـ
--      home_slot/away_slot كمرجع بنيوي ثابت، وnext_match_id مربوط من البداية،
--      والطرفين (club_id/user_id) بيتملّوا لما يتحدد الفايز (الانتشار).
--   ٤) المحاكاة بنفس روح football_match_play (db/140): متوقع أهداف
--      1.25 × (هجوم/دفاع)^2.2 محدود [0.3..4.5] ومحاكاة ٩٠ دقيقة.
--      التعادل → ركلات ترجيح مبسطة: عشوائي بتحيز للقوة — احتمال فوز
--      الفريق بقوته الأساسية = base / (base + base_الخصم) (موثّق تحت).
--   ٥) مباريات الـ AI vs AI بتتحسم عشوائيًا بعد كل دور للمستخدم (بنفس
--      النموذج)، وبنكمل الأدوار اللاحقة أوتوماتيك لو مافيش مستخدمين تانيين
--      — البطولة ماتتحبسش لو المستخدم الوحيد خرج بدري.
--   ٦) 💰 مكافأة البطل: award_coins('football_cup_win', cup_id) — الفرع
--      جاهز في db/141 (٥٠ كوين، سقف ١/يوم، الدليل صف entries بـ placement=1).
--      مفيش أي insert مباشر في coin_ledger من الملف ده.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_cups — البطولة
-- ----------------------------------------------------------------------------
create table if not exists public.football_cups (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  size           int  not null default 8 check (size = 8), -- ٨ فرق بس مبدئيًا
  season_tag     text not null default '',
  status         text not null default 'open' check (status in ('open','running','done')),
  winner_club_id uuid references public.football_clubs(id) on delete set null,
  created_at     timestamptz not null default now()
);

alter table public.football_cups enable row level security;

-- ----------------------------------------------------------------------------
-- ٢) football_cup_entries — المشاركون (user_id = null لفرق الـ AI)
--    ai_name/ai_rating: هوية وقوة فرق الـ AI (مسمّيات ثابتة في lib/football-cup.ts)
-- ----------------------------------------------------------------------------
create table if not exists public.football_cup_entries (
  cup_id    uuid not null references public.football_cups(id) on delete cascade,
  club_id   uuid references public.football_clubs(id) on delete cascade,
  user_id   uuid references public.profiles(id) on delete cascade,
  slot      int  not null check (slot between 1 and 8),
  ai_name   text,
  ai_rating int  check (ai_rating between 40 and 97),
  placement int  check (placement is null or placement between 1 and 8),
  unique (cup_id, club_id),
  unique (cup_id, slot)
);

-- بطل واحد بس لكل بطولة (placement غير فارغ فريد لكل بطولة)
create unique index if not exists football_cup_entries_placement_idx
  on public.football_cup_entries (cup_id, placement) where placement is not null;

alter table public.football_cup_entries enable row level security;

-- ----------------------------------------------------------------------------
-- ٣) football_cup_matches — شجرة المواجهات
--    round: ١ = ربع النهائي، ٢ = نصف النهائي، ٣ = النهائي.
--    home_slot/away_slot: المرجع البنيوي (slot في entries) — بيفضل null
--    في الأدوار اللي بعد ربع النهائي لحد ما يتحدد الفايز، وhome_club_id /
--    home_user_id بيتملّوا ساعتها (بيمشوش لفرق الـ AI — هما null عندها).
-- ----------------------------------------------------------------------------
create table if not exists public.football_cup_matches (
  id            uuid primary key default gen_random_uuid(),
  cup_id        uuid not null references public.football_cups(id) on delete cascade,
  round         int  not null check (round between 1 and 3),
  home_club_id  uuid references public.football_clubs(id) on delete cascade,
  home_user_id  uuid references public.profiles(id) on delete cascade,
  away_club_id  uuid references public.football_clubs(id) on delete cascade,
  away_user_id  uuid references public.profiles(id) on delete cascade,
  home_slot     int,
  away_slot     int,
  home_goals    int  check (home_goals between 0 and 20),
  away_goals    int  check (away_goals between 0 and 20),
  played        boolean not null default false,
  next_match_id uuid references public.football_cup_matches(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists football_cup_matches_cup_idx
  on public.football_cup_matches (cup_id, round, created_at);

alter table public.football_cup_matches enable row level security;

-- الوصول المباشر مقفول: القراءة والكتابة عبر security definer فقط (توثيق فوق)
revoke all on public.football_cups, public.football_cup_entries, public.football_cup_matches
  from anon, authenticated;

-- ============================================================================
-- دوال مساعدة داخلية — بيتنادى عليها من RPCs بس (من غير grant لـ authenticated)
-- ============================================================================

-- قوة نادي: نفس روح football_match_play — قوة الخطوط من الأساسيين + التكتيك
create or replace function public.football_cup_club_strength(p_club_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_club public.football_clubs%rowtype;
  v_gk numeric; v_def numeric; v_mid numeric; v_att numeric;
  v_defn int; v_midn int; v_attn int; v_xi int;
begin
  select * into v_club from public.football_clubs where id = p_club_id;
  if not found then
    raise exception 'football_cup_club_strength: النادي مش موجود';
  end if;

  select
    count(*) filter (where squad_slot is not null),
    avg(overall) filter (where public.football_position_group(position) = 'GK'),
    avg(overall) filter (where public.football_position_group(position) = 'DEF'),
    avg(overall) filter (where public.football_position_group(position) = 'MID'),
    avg(overall) filter (where public.football_position_group(position) = 'ATT'),
    count(*) filter (where public.football_position_group(position) = 'DEF'),
    count(*) filter (where public.football_position_group(position) = 'MID'),
    count(*) filter (where public.football_position_group(position) = 'ATT')
    into v_xi, v_gk, v_def, v_mid, v_att, v_defn, v_midn, v_attn
    from public.football_players where club_id = p_club_id and squad_slot is not null;

  if v_xi < 11 or v_defn = 0 or v_midn = 0 or v_attn = 0 then
    raise exception 'football_cup_club_strength: التشكيلة ناقصة — ظبطها في Squad الأول';
  end if;

  -- تأثير التكتيك (نفس معادلة db/140)
  v_att := v_att + case v_club.mentality when 'attacking' then 4 when 'defensive' then -4 else 0 end
                  + case v_club.pressing when 'high' then 2 when 'low' then -1 else 0 end;
  v_def := v_def + case v_club.mentality when 'defensive' then 4 when 'attacking' then -3 else 0 end
                  + case v_club.pressing when 'high' then -2 when 'low' then 1 else 0 end;
  if v_club.tempo = 'fast' then v_att := v_att + 1; end if;
  if v_club.tempo = 'slow' then v_def := v_def + 1; end if;

  return jsonb_build_object(
    'base', round((v_gk + v_def + v_mid + v_att) / 4.0),
    'att', v_att, 'def', v_def
  );
end;
$$;

-- نشر الفايز للمباراة اللي بعدها: أول side فاضي في next_match_id بياخده
create or replace function public.football_cup_propagate(p_match_id uuid, p_winner_slot int)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_next uuid;
begin
  select next_match_id into v_next from public.football_cup_matches where id = p_match_id;
  if v_next is null then
    return;
  end if;

  update public.football_cup_matches nm set
    home_slot    = case when nm.home_slot is null then p_winner_slot else nm.home_slot end,
    away_slot    = case when nm.home_slot is not null and nm.away_slot is null then p_winner_slot else nm.away_slot end,
    home_club_id = case when nm.home_slot is null then e.club_id else nm.home_club_id end,
    home_user_id = case when nm.home_slot is null then e.user_id else nm.home_user_id end,
    away_club_id = case when nm.home_slot is not null and nm.away_slot is null then e.club_id else nm.away_club_id end,
    away_user_id = case when nm.home_slot is not null and nm.away_slot is null then e.user_id else nm.away_user_id end
  from public.football_cup_entries e
  where nm.id = v_next
    and e.cup_id = nm.cup_id
    and e.slot = p_winner_slot;
end;
$$;

-- إغلاق البطولة بعد النهائي: البطل placement=1 والوصيف 2 + تسجيل الفايز
create or replace function public.football_cup_finalize(p_cup_id uuid, p_winner_slot int, p_loser_slot int)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  update public.football_cup_entries set placement = 1
   where cup_id = p_cup_id and slot = p_winner_slot;
  update public.football_cup_entries set placement = 2
   where cup_id = p_cup_id and slot = p_loser_slot;
  update public.football_cups set
    status = 'done',
    winner_club_id = (select club_id from public.football_cup_entries
                       where cup_id = p_cup_id and slot = p_winner_slot)
   where id = p_cup_id;
end;
$$;

-- ============================================================================
-- RPCs — security definer + revoke/grant
-- ============================================================================

-- ----------------------------------------------------------------------------
-- football_cup_list — البطولات المفتوحة والجارية + حالة دخول نادي المستخدم
-- ----------------------------------------------------------------------------
create or replace function public.football_cup_list()
returns setof jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_my_club uuid;
  v_cu record;
begin
  if auth.uid() is null then
    raise exception 'football_cup_list: لازم تكون داخل بحسابك';
  end if;

  select id into v_my_club from public.football_clubs where user_id = auth.uid();

  for v_cu in
    select * from public.football_cups
     where status in ('open','running')
     order by created_at asc
  loop
    return query select jsonb_build_object(
      'id', v_cu.id, 'name', v_cu.name, 'size', v_cu.size,
      'status', v_cu.status, 'season_tag', v_cu.season_tag,
      'filled', (select count(*) from public.football_cup_entries e where e.cup_id = v_cu.id),
      'my_joined', exists (
        select 1 from public.football_cup_entries e
         where e.cup_id = v_cu.id and e.club_id = v_my_club),
      'my_slot', (
        select e.slot from public.football_cup_entries e
         where e.cup_id = v_cu.id and e.club_id = v_my_club),
      'teams', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'slot', e.slot,
                 'name', coalesce(c.name, e.ai_name, '—'),
                 'is_ai', (e.club_id is null),
                 'is_me', coalesce(e.club_id = v_my_club, false),
                 'placement', e.placement
               ) order by e.slot), '[]'::jsonb)
        from public.football_cup_entries e
        left join public.football_clubs c on c.id = e.club_id
        where e.cup_id = v_cu.id)
    );
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------
-- football_cup_join — الدخول لبطولة مفتوحة (null → أول مفتوحة أو ينشئ واحدة)
--   • مرفوض لو البطولة مش open (running/done).
--   • بيعبّي الأماكن الناقصة بفرق AI (أسماء ثابتة + قوة ±٤ من قوة ناديك).
--   • أول ما الأماكن تمتلي: يبني الشجرة كلها (٤ ربع بمواجهات عشوائية + نصف +
--     نهائي) ويحوّل status إلى running.
-- ----------------------------------------------------------------------------
create or replace function public.football_cup_join(p_cup_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid       uuid := auth.uid();
  v_club_id   uuid;
  v_cup       public.football_cups%rowtype;
  v_missing   int[];
  v_slot      int;
  v_i         int;
  v_s1        int;
  v_s2        int;
  v_c1        uuid;
  v_u1        uuid;
  v_c2        uuid;
  v_u2        uuid;
  v_rating    numeric;
  v_ename     text;
  v_count     int;
  v_shuffled  int[];
  v_sf1       uuid;
  v_sf2       uuid;
  v_f         uuid;
  v_created   boolean := false;
  -- أسماء فرق الـ AI الثابتة — لازم تفضل مطابقة لـ AI_CLUB_NAMES في
  -- lib/games/football-cup.ts (الاختبارات بتضمن التطابق)
  v_ai_names  text[] := array['فانتوم يونايتد','صقور النيل','عمالقة الظل','نوافذ الفجر',
                              'مارد الصحراء','نسور ماجِك','تنانين الدلتا','فهد القاهرة'];
begin
  if v_uid is null then
    raise exception 'football_cup_join: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_cup_join: الزائر مادخلش كأس — سجّل حساب';
  end if;

  select id into v_club_id from public.football_clubs where user_id = v_uid;
  if v_club_id is null then
    raise exception 'football_cup_join: معكش نادي';
  end if;

  if p_cup_id is null then
    select * into v_cup from public.football_cups
     where status = 'open' order by created_at asc limit 1;
    if not found then
      insert into public.football_cups (name, size, season_tag, status)
      values ('كأس ماجِك', 8, 'C-' || to_char(now(), 'YYYYMMDD-HH24MI'), 'open')
      returning * into v_cup;
      v_created := true;
    end if;
  else
    select * into v_cup from public.football_cups where id = p_cup_id;
    if not found then
      raise exception 'football_cup_join: البطولة مش موجودة';
    end if;
    -- 🚫 مرفوض: الدخول لبطولة شغّالة أو خلصت
    if v_cup.status <> 'open' then
      raise exception 'football_cup_join: مرفوض — البطولة % (مش مفتوحة للدخول)', v_cup.status;
    end if;
  end if;

  if exists (select 1 from public.football_cup_entries
              where cup_id = v_cup.id and club_id = v_club_id) then
    raise exception 'football_cup_join: ناديك داخل البطولة دي بالفعل';
  end if;

  select array_agg(s order by s) into v_missing
    from generate_series(1, v_cup.size) s
   where not exists (
     select 1 from public.football_cup_entries e
      where e.cup_id = v_cup.id and e.slot = s);
  if v_missing is null then
    raise exception 'football_cup_join: البطولة مكتملة';
  end if;
  v_slot := v_missing[1];

  insert into public.football_cup_entries (cup_id, club_id, user_id, slot)
  values (v_cup.id, v_club_id, v_uid, v_slot);

  -- قوة مرجعية لفرق الـ AI: قريبة من قوة أعضاء البطولة (±٤) ومحصورة ٤٠..٩٧
  v_rating := (public.football_cup_club_strength(v_club_id) ->> 'base')::numeric;

  for v_i in 2..array_length(v_missing, 1) loop
    -- اسم AI مش مستخدم في البطولة دي (الترتيب الثابت للأولوية)
    select u.n into v_ename
      from unnest(v_ai_names) with ordinality u(n, ord)
     where not exists (
       select 1 from public.football_cup_entries e
        where e.cup_id = v_cup.id and e.ai_name = u.n)
     order by u.ord limit 1;

    insert into public.football_cup_entries (cup_id, club_id, user_id, slot, ai_name, ai_rating)
    values (v_cup.id, null, null, v_missing[v_i], v_ename,
            greatest(40, least(97, round(v_rating + (random() * 8 - 4))::int)));
  end loop;

  select count(*) into v_count from public.football_cup_entries where cup_id = v_cup.id;

  -- الأماكن تمتلي → بناء الشجرة كاملة + status = running
  if v_count >= v_cup.size then
    select array_agg(slot) into v_shuffled
      from (select slot from public.football_cup_entries
             where cup_id = v_cup.id order by random()) t;

    -- النصف النهائي والنهائي الأول عشان نربط next_match_id من البداية
    insert into public.football_cup_matches (cup_id, round) values (v_cup.id, 2)
      returning id into v_sf1;
    insert into public.football_cup_matches (cup_id, round) values (v_cup.id, 2)
      returning id into v_sf2;
    insert into public.football_cup_matches (cup_id, round) values (v_cup.id, 3)
      returning id into v_f;
    update public.football_cup_matches set next_match_id = v_f
     where id in (v_sf1, v_sf2);

    -- ربع النهائي: ٤ مواجهات عشوائية (shuffle الـ slots)
    for v_i in 1..4 loop
      v_s1 := v_shuffled[2 * v_i - 1];
      v_s2 := v_shuffled[2 * v_i];
      select club_id, user_id into v_c1, v_u1
        from public.football_cup_entries where cup_id = v_cup.id and slot = v_s1;
      select club_id, user_id into v_c2, v_u2
        from public.football_cup_entries where cup_id = v_cup.id and slot = v_s2;

      insert into public.football_cup_matches
        (cup_id, round, home_slot, away_slot,
         home_club_id, home_user_id, away_club_id, away_user_id, next_match_id)
      values (v_cup.id, 1, v_s1, v_s2, v_c1, v_u1, v_c2, v_u2,
              case when v_i <= 2 then v_sf1 else v_sf2 end);
    end loop;

    update public.football_cups set status = 'running' where id = v_cup.id;
  end if;

  return jsonb_build_object(
    'cup_id', v_cup.id, 'slot', v_slot, 'created', v_created,
    'entries', v_count,
    'status', (select status from public.football_cups where id = v_cup.id)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- football_cup_play — لعب أقدم مباراة غير ملعوبة لناديك في البطولة الجارية
--   ١) البحث بالـ slot: أقدم دور غير ملعوف فيه slot ناديك.
--   ٢) 🛡️ الحارس: لو طرف المباراة لسه محسومش (الدور اللي فات مخلصش)
--      → مرفوض.
--   ٣) المحاكاة بنفس روح football_match_play (db/140) — والتعادل بيتحسم
--      بركلات ترجيح مبسطة: احتمال فوز ناديك = قوتك / (قوتك + قوة خصمك)
--      (عشوائي بتحيز للقوة — موثّق).
--   ٤) بعد مباراتك: بنحسم مباريات الـ AI vs AI (وبنكمل الأدوار اللاحقة لو
--      كله AI) — عشان البطولة تفضل تمشي حتى لو المستخدم خرج.
--   ٥) النهائي: placement (بطل ١ / وصيف ٢) + status=done + winner_club_id
--      + 💰 مكافأة البطل عبر award_coins('football_cup_win', cup_id)
--      — البلع exception لو السقف خلص (١/يوم).
-- ----------------------------------------------------------------------------
create or replace function public.football_cup_play()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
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
$$;

-- ----------------------------------------------------------------------------
-- football_cup_state — شجرة البطولة: الأدوار والمباريات والأسماء والنتائج
-- ----------------------------------------------------------------------------
create or replace function public.football_cup_state(p_cup_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_cu      public.football_cups%rowtype;
  v_my_club uuid;
begin
  if auth.uid() is null then
    raise exception 'football_cup_state: لازم تكون داخل بحسابك';
  end if;

  select * into v_cu from public.football_cups where id = p_cup_id;
  if not found then
    raise exception 'football_cup_state: البطولة مش موجودة';
  end if;

  select id into v_my_club from public.football_clubs where user_id = auth.uid();

  return jsonb_build_object(
    'cup', jsonb_build_object(
      'id', v_cu.id, 'name', v_cu.name, 'size', v_cu.size,
      'status', v_cu.status, 'season_tag', v_cu.season_tag,
      'winner_club_id', v_cu.winner_club_id),
    'my_club_id', v_my_club,
    'entries', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'slot', e.slot,
               'name', coalesce(c.name, e.ai_name, '—'),
               'is_ai', (e.club_id is null),
               'is_me', coalesce(e.club_id = v_my_club, false),
               'placement', e.placement
             ) order by e.slot), '[]'::jsonb)
      from public.football_cup_entries e
      left join public.football_clubs c on c.id = e.club_id
      where e.cup_id = v_cu.id),
    'rounds', (
      select coalesce(jsonb_agg(t.round_obj order by t.r), '[]'::jsonb)
      from (
        select r,
          jsonb_build_object('round', r, 'matches', coalesce((
            select jsonb_agg(jsonb_build_object(
                     'id', m.id, 'round', m.round, 'played', m.played,
                     'home_goals', m.home_goals, 'away_goals', m.away_goals,
                     'home', jsonb_build_object(
                       'slot', m.home_slot,
                       'name', coalesce(hc.name, he.ai_name, '؟'),
                       'is_ai', (m.home_slot is not null and he.club_id is null),
                       'is_me', coalesce(hc.id = v_my_club, false)),
                     'away', jsonb_build_object(
                       'slot', m.away_slot,
                       'name', coalesce(ac.name, ae.ai_name, '؟'),
                       'is_ai', (m.away_slot is not null and ae.club_id is null),
                       'is_me', coalesce(ac.id = v_my_club, false))
                   ) order by m.created_at, m.id)
            from public.football_cup_matches m
            left join public.football_cup_entries he
              on he.cup_id = m.cup_id and he.slot = m.home_slot
            left join public.football_clubs hc on hc.id = he.club_id
            left join public.football_cup_entries ae
              on ae.cup_id = m.cup_id and ae.slot = m.away_slot
            left join public.football_clubs ac on ac.id = ae.club_id
           where m.cup_id = v_cu.id and m.round = r), '[]'::jsonb))
        as round_obj
        from generate_series(1, 3) r
      ) t)
  );
end;
$$;

-- الصلاحيات: revoke من public + grant لـ authenticated (نفس نمط db/137/140)
revoke all on function public.football_cup_club_strength(uuid) from public;
revoke all on function public.football_cup_propagate(uuid, int) from public;
revoke all on function public.football_cup_finalize(uuid, int, int) from public;
revoke all on function public.football_cup_list() from public;
revoke all on function public.football_cup_join(uuid) from public;
revoke all on function public.football_cup_play() from public;
revoke all on function public.football_cup_state(uuid) from public;

grant execute on function public.football_cup_list() to authenticated;
grant execute on function public.football_cup_join(uuid) to authenticated;
grant execute on function public.football_cup_play() to authenticated;
grant execute on function public.football_cup_state(uuid) to authenticated;

COMMIT;
