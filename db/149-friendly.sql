-- ============================================================================
-- 149 — المباريات الودية بين المديرين (Magic Football — Manager Profile)
--
-- تحديات ودية موجّهة دايمًا لصديق محدد (نظام الأصدقاء db/100):
--   ١) المتحدّي بيسجّل نتيجته (٠-٥ أهداف — من لعبة penalty أو اختيار حر)
--      وقوة الـ XI بتاعته (متوسط overall الأساسيين) وقت التحدي.
--   ٢) الصديق بيردّ بنتيجته (٠-٥) — والدالة بتحسم:
--      «قوة الطرفين + نتايجهم تتحول لفارق، الأعلى كسبانًا»:
--        نقاط كل جهة = أهدافه + قوته/١٠  →  الفارق الأعلى كسبان
--        تعادل تام → قرعة موثقة على السيرفر (random() < 0.5) زي db/145.
--   ٣) مكافأة XP مدير مباشرة على football_clubs.manager_xp:
--        الفايز +٣ · الخاسر +١ — ممنوع أي كتابة في coin_ledger هنا
--        (الودية هوا بلا كوينز، والمستوى بيتشتق من الـ XP في الـ lib والـ UI:
--         level = 1 + floor(sqrt(xp / 40)) — منحنى CURVE=40 الموثق).
--
-- كل الكتابة عبر RPCs security definer — RLS للجدول قراءة للطرفين بس.
-- جدول football_trophies (db/146b) بيُقرأ فقط في صفحة المدير — بيتكتب فيه
-- من محرك المواسم والمكوس، مش من هنا.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) جدول الوديات
-- ----------------------------------------------------------------------------
create table if not exists public.football_friendlies (
  id                uuid primary key default gen_random_uuid(),
  challenger_id     uuid not null references public.profiles(id) on delete cascade,
  challenged_id     uuid not null references public.profiles(id) on delete cascade,
  challenger_goals  int  not null check (challenger_goals between 0 and 5),
  challenged_goals  int  check (challenged_goals between 0 and 5),
  challenger_rating int  not null check (challenger_rating between 1 and 99),
  challenged_rating int  check (challenged_rating between 1 and 99),
  status            text not null default 'open'
                    check (status in ('open','answered','done')),
  winner_id         uuid,
  created_at        timestamptz not null default now(),
  answered_at       timestamptz
);

create index if not exists idx_friendlies_challenged_open
  on public.football_friendlies (challenged_id) where status = 'open';
create index if not exists idx_friendlies_parties_done
  on public.football_friendlies (created_at desc) where status = 'done';

alter table public.football_friendlies enable row level security;

-- قراءة: الطرفان بس — التحديات الواصلة ليك بتتقرا عبر
-- football_friendly_open (security definer) أو قراءة مباشرة لسجلك.
drop policy if exists "friendlies: participants read" on public.football_friendlies;
create policy "friendlies: participants read"
  on public.football_friendlies
  for select
  using (auth.uid() = challenger_id or auth.uid() = challenged_id);

-- الكتابة: مفيش سياسات insert/update/delete مباشرة خالص —
-- كل التحولات (إنشاء/إجابة/حسم) عبر RPCs security definer.

-- ----------------------------------------------------------------------------
-- ٢) قوة الـ XI — متوسط overall الأساسيين (زي روح محرك الماتش db/140)
-- ----------------------------------------------------------------------------
create or replace function public.football_xi_rating(p_club uuid)
returns int
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce(round(avg(overall)), 0)::int
    from public.football_players
   where club_id = p_club and squad_slot is not null;
$$;

-- ----------------------------------------------------------------------------
-- ٣) إنشاء ودية موجّهة — لصديق محدد (تحقق صداقة) + سقف ٣ مفتوحة صادرة
--    p_goals = نتيجة المتحدّي (٠-٥) — لازم تتسجل عشان challenger_goals NOT NULL
-- ----------------------------------------------------------------------------
create or replace function public.football_friendly_create(
  p_challenged uuid,
  p_goals      int default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_open    int;
  v_rating  int;
  v_club    uuid;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception 'football_friendly_create: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_friendly_create: الزائر مايتحداش — سجّل حساب';
  end if;
  if p_challenged is null then
    raise exception 'football_friendly_create: التحدي لازم يكون موجّه لصديق محدد';
  end if;
  if p_challenged = v_uid then
    raise exception 'football_friendly_create: ماتتحداش نفسك 😅';
  end if;
  if not exists (
    select 1 from public.friendships f
     where f.user_id = v_uid and f.friend_id = p_challenged
  ) then
    raise exception 'football_friendly_create: الودية لأصدقائك بس';
  end if;
  if p_goals is null or p_goals < 0 or p_goals > 5 then
    raise exception 'football_friendly_create: سجّل نتيجتك الأول (٠-٥ أهداف)';
  end if;

  -- سقف ٣ وديات مفتوحة صادرة في نفس الوقت
  select count(*) into v_open
    from public.football_friendlies
   where challenger_id = v_uid and status = 'open';
  if v_open >= 3 then
    raise exception 'football_friendly_create: عندك ٣ وديات مفتوحة — استنى ردود الأصدقاء الأول';
  end if;

  -- لازم يكون عندك نادي بتشكيلة كاملة ١١ أساسي (قوة XI حقيقية)
  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_friendly_create: معكش نادي — اعمل ناديك الأول';
  end if;
  if (select count(*) from public.football_players
       where club_id = v_club and squad_slot is not null) < 11 then
    raise exception 'football_friendly_create: التشكيلة ناقصة — الودية محتاجة ١١ أساسي';
  end if;
  v_rating := public.football_xi_rating(v_club);

  insert into public.football_friendlies
    (challenger_id, challenged_id, challenger_goals, challenger_rating, status)
  values (v_uid, p_challenged, p_goals, v_rating, 'open')
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'challenger_id', v_uid,
                            'challenged_id', p_challenged,
                            'challenger_goals', p_goals,
                            'challenger_rating', v_rating, 'status', 'open');
end;
$$;

-- ----------------------------------------------------------------------------
-- ٤) الوديات الموجهة ليك — من أصحابك مع أسماء وألوان أندية المتحدّين
-- ----------------------------------------------------------------------------
create or replace function public.football_friendly_open()
returns table (
  id                uuid,
  challenger_id     uuid,
  challenger_name   text,
  challenger_club   text,
  challenger_color  text,
  challenger_goals  int,
  challenger_rating int,
  created_at        timestamptz
)
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select
    fr.id,
    fr.challenger_id,
    coalesce(sp.display_name, p.display_name) as challenger_name,
    c.name as challenger_club,
    c.primary_color as challenger_color,
    fr.challenger_goals,
    fr.challenger_rating,
    fr.created_at
  from public.football_friendlies fr
  join public.profiles p on p.id = fr.challenger_id
  left join public.social_profiles sp on sp.user_id = fr.challenger_id
  left join public.football_clubs c on c.user_id = fr.challenger_id
  where fr.status = 'open'
    and fr.challenged_id = auth.uid()
  order by fr.created_at desc;
$$;

-- ----------------------------------------------------------------------------
-- ٥) الإجابة والحسم — الصديق بيسجل نتيجته (٠-٥) والسيرفر بيحسم:
--      نقاط الجهة = أهداف + قوة/١٠  → الأعلى كسبان · تعادل → قرعة موثقة
--    مكافأة XP مدير مباشرة: الفايز +٣ · الخاسر +١ (ممنوع coin_ledger هنا)
-- ----------------------------------------------------------------------------
create or replace function public.football_friendly_answer(
  p_friendly_id uuid,
  p_goals       int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid      uuid := auth.uid();
  v_row      public.football_friendlies%rowtype;
  v_club     uuid;
  v_rating   int;
  v_ch_score numeric;
  v_cd_score numeric;
  v_winner   uuid;
  v_outcome  text;
begin
  if v_uid is null then
    raise exception 'football_friendly_answer: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_friendly_answer: الزائر مايردّش — سجّل حساب';
  end if;
  if p_goals is null or p_goals < 0 or p_goals > 5 then
    raise exception 'football_friendly_answer: النتيجة لازم تكون بين ٠ و٥ أهداف';
  end if;

  select * into v_row
    from public.football_friendlies
   where id = p_friendly_id
   for update;
  if not found then
    raise exception 'football_friendly_answer: الودية مش موجودة';
  end if;
  -- رفض جواب نفسك
  if v_row.challenger_id = v_uid then
    raise exception 'football_friendly_answer: ماتجاوبش على ودية أنت متحديها';
  end if;
  -- رفض جواب من غير طرف (الودية موجّهة لصديق محدد — مش لأي حد)
  if v_row.challenged_id <> v_uid then
    raise exception 'football_friendly_answer: الودية دي موجّهة لحد تاني';
  end if;
  -- رفض جواب مكرر
  if v_row.status <> 'open' then
    raise exception 'football_friendly_answer: الودية دي اتجاوب عليها خلاص';
  end if;

  -- قوة XI بتاعة المجيب لازم تكون جاهزة
  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_friendly_answer: معكش نادي — اعمل ناديك الأول';
  end if;
  if (select count(*) from public.football_players
       where club_id = v_club and squad_slot is not null) < 11 then
    raise exception 'football_friendly_answer: التشكيلة ناقصة — الودية محتاجة ١١ أساسي';
  end if;

  update public.football_friendlies
     set challenged_goals = p_goals,
         challenged_rating = public.football_xi_rating(v_club),
         status = 'done',
         answered_at = now()
   where id = p_friendly_id
  returning * into v_row;

  -- الحسم: قوة الطرفين + نتايجهم تتحول لفارق (أهداف + قوة/١٠)
  v_ch_score := v_row.challenger_goals + v_row.challenger_rating / 10.0;
  v_cd_score := v_row.challenged_goals  + v_row.challenged_rating  / 10.0;
  if v_cd_score > v_ch_score then
    v_winner := v_uid; v_outcome := 'answered_win';
  elsif v_cd_score < v_ch_score then
    v_winner := v_row.challenger_id; v_outcome := 'challenger_win';
  else
    -- تعادل تام → قرعة عشوائية موثقة على السيرفر (outcome='coin_flip')
    v_winner := case when random() < 0.5 then v_uid else v_row.challenger_id end;
    v_outcome := 'coin_flip';
  end if;

  update public.football_friendlies
     set winner_id = v_winner
   where id = p_friendly_id;

  -- مكافأة XP مدير مباشرة على football_clubs (فايز ٣ · خاسر ١)
  -- ممنوع coin_ledger / award_coins هنا — الودية بلا كوينز.
  update public.football_clubs
     set manager_xp = manager_xp + case when user_id = v_winner then 3 else 1 end
   where user_id in (v_row.challenger_id, v_row.challenged_id);

  return jsonb_build_object(
    'id', p_friendly_id,
    'challenger_goals', v_row.challenger_goals,
    'challenger_rating', v_row.challenger_rating,
    'challenged_goals', v_row.challenged_goals,
    'challenged_rating', v_row.challenged_rating,
    'winner_id', v_winner,
    'you_won', (v_winner = v_uid),
    'outcome', v_outcome,
    'xp_gain', case when v_winner = v_uid then 3 else 1 end
  );
end;
$$;

revoke all on function public.football_xi_rating(uuid) from public;
revoke all on function public.football_friendly_create(uuid, int) from public;
revoke all on function public.football_friendly_open() from public;
revoke all on function public.football_friendly_answer(uuid, int) from public;
grant execute on function public.football_xi_rating(uuid) to authenticated;
grant execute on function public.football_friendly_create(uuid, int) to authenticated;
grant execute on function public.football_friendly_open() to authenticated;
grant execute on function public.football_friendly_answer(uuid, int) to authenticated;

COMMIT;
