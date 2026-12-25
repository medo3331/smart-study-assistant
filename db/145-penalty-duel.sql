-- ============================================================================
-- 145 — PENALTY DUEL ⚽🥊 (Magic Penalty — Phase 2 completion)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- تحديات ركلات جزاء غير متزامنة بين مستخدمين حقيقيين:
--   ١) المتحدّي بيلعب Shootout ضد الحارس AI، وبيسجّل نتيجته (أهداف من ٥
--      تسديدات) كتحدٍّ مفتوح أو موجّه لصاحبه.
--   ٢) الخصم بيلعب ٥ تسديدات بنفس القواعد (حارس AI) ويسجّل نتيجته —
--      والسيرفر بيحسم الفائز.
--   ٣) حسم الفائز: أهداف أكثر يكسب · التعادل → موت مفاجئ مبسّط موثّق:
--      قرعة عشوائية على السيرفر (random() < 0.5) — بلا جولات إضافية
--      في المرحلة دي، والقرعة مسجّلة في نتيجة الدالة عشان الشفافية.
--
-- اقتصاد: ممنوع أي كتابة في coin_ledger أو award_coins أو coin_source_rules
-- — التحدي هوا بلا مكافأة كوينز في المرحلة دي.
-- مستقبل: مصدر 'penalty_duel_win' عبر award_coins بإثبات صف challenge
-- بحالة done وwinner_id = المستخدم (نمط football_win في db/140).
--
-- الأصدقاء: المشروع فيه نظام أصدقاء كامل (db/100: friendships +
-- list_community_friends) — التحدي يقدر يكون مفتوح (challenged_id null)
-- أو موجّه لصديق (نتحقق من الصداقة سيرفر-سايد).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) جدول التحديات
-- ----------------------------------------------------------------------------
create table if not exists public.football_penalty_challenges (
  id               uuid primary key default gen_random_uuid(),
  challenger_id    uuid not null references public.profiles(id) on delete cascade,
  challenged_id    uuid references public.profiles(id) on delete cascade,
  challenger_goals int  not null check (challenger_goals between 0 and 5),
  challenger_shots int  not null default 5 check (challenger_shots = 5),
  challenged_goals int  check (challenged_goals between 0 and 5),
  status           text not null default 'open'
                   check (status in ('open','answered','done')),
  winner_id        uuid,
  created_at       timestamptz not null default now(),
  answered_at      timestamptz
);

create index if not exists idx_penalty_challenges_open
  on public.football_penalty_challenges (created_at desc) where status = 'open';
create index if not exists idx_penalty_challenges_challenger_open
  on public.football_penalty_challenges (challenger_id) where status = 'open';

alter table public.football_penalty_challenges enable row level security;

-- قراءة: الطرفان بس — التحديات المفتوحة العامة بتتقرا عبر
-- football_penalty_challenge_open (security definer) مش مباشرة.
drop policy if exists "penalty_challenges: participants read" on public.football_penalty_challenges;
create policy "penalty_challenges: participants read"
  on public.football_penalty_challenges
  for select
  using (auth.uid() = challenger_id or auth.uid() = challenged_id);

-- كتابة: المالك بس — إنشاء التحدي من صاحبه (الإجابة كلها عبر RPCs).
drop policy if exists "penalty_challenges: challenger insert" on public.football_penalty_challenges;
create policy "penalty_challenges: challenger insert"
  on public.football_penalty_challenges
  for insert
  with check (auth.uid() = challenger_id);

-- التحديث والحذف: مفيش سياسات مباشرة — كل التحولات (إجابة/حسم) عبر
-- RPCs security definer، فمفيش حد يعدّل تحدي مباشرة حتى لو طرف فيه.

-- ----------------------------------------------------------------------------
-- ٢) إنشاء تحدٍّ — p_challenged اختياري (تحدٍّ موجّه لصديق)
-- ----------------------------------------------------------------------------
create or replace function public.football_penalty_challenge_create(
  p_goals      int,
  p_challenged uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_open  int;
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'football_penalty_challenge_create: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_penalty_challenge_create: الزائر مايتحداش — سجّل حساب';
  end if;
  if p_goals is null or p_goals < 0 or p_goals > 5 then
    raise exception 'football_penalty_challenge_create: الأهداف لازم تكون بين ٠ و٥';
  end if;
  -- التحدي الموجّه: للصديق بس، ومش لنفسك
  if p_challenged is not null then
    if p_challenged = v_uid then
      raise exception 'football_penalty_challenge_create: ماتتحداش نفسك 😅';
    end if;
    if not exists (
      select 1 from public.friendships f
       where f.user_id = v_uid and f.friend_id = p_challenged
    ) then
      raise exception 'football_penalty_challenge_create: التحدي الموجّه لأصدقائك بس';
    end if;
  end if;

  -- سقف ٣ تحديات مفتوحة في نفس الوقت لكل مستخدم
  select count(*) into v_open
    from public.football_penalty_challenges
   where challenger_id = v_uid and status = 'open';
  if v_open >= 3 then
    raise exception 'football_penalty_challenge_create: عندك ٣ تحديات مفتوحة — استنى حد يجاوبها الأول';
  end if;

  insert into public.football_penalty_challenges (challenger_id, challenged_id, challenger_goals)
  values (v_uid, p_challenged, p_goals)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'challenger_id', v_uid,
                            'challenged_id', p_challenged,
                            'challenger_goals', p_goals, 'status', 'open');
end;
$$;

-- ----------------------------------------------------------------------------
-- ٣) قائمة التحديات المفتوحة — من غيرك أو الموجّهة ليك
-- ----------------------------------------------------------------------------
create or replace function public.football_penalty_challenge_open()
returns table (
  id               uuid,
  challenger_id    uuid,
  challenger_name  text,
  challenger_goals int,
  challenger_shots int,
  is_targeted      boolean,
  created_at       timestamptz
)
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select
    c.id,
    c.challenger_id,
    coalesce(sp.display_name, p.display_name) as challenger_name,
    c.challenger_goals,
    c.challenger_shots,
    (c.challenged_id is not null) as is_targeted,
    c.created_at
  from public.football_penalty_challenges c
  join public.profiles p on p.id = c.challenger_id
  left join public.social_profiles sp on sp.user_id = c.challenger_id
  where c.status = 'open'
    and c.challenger_id <> auth.uid()
    and (c.challenged_id is null or c.challenged_id = auth.uid())
  order by c.created_at desc;
$$;

-- ----------------------------------------------------------------------------
-- ٤) الإجابة — الخصم بيلعب ٥ تسديدات ويسجّل نتيجته، والسيرفر بيحسم
-- ----------------------------------------------------------------------------
create or replace function public.football_penalty_challenge_answer(
  p_challenge_id uuid,
  p_goals        int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_row     public.football_penalty_challenges%rowtype;
  v_winner  uuid;
  v_outcome text;
begin
  if v_uid is null then
    raise exception 'football_penalty_challenge_answer: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_penalty_challenge_answer: الزائر مايردّش — سجّل حساب';
  end if;
  if p_goals is null or p_goals < 0 or p_goals > 5 then
    raise exception 'football_penalty_challenge_answer: الأهداف لازم تكون بين ٠ و٥';
  end if;

  select * into v_row
    from public.football_penalty_challenges
   where id = p_challenge_id
   for update;
  if not found then
    raise exception 'football_penalty_challenge_answer: التحدي مش موجود';
  end if;
  if v_row.challenger_id = v_uid then
    raise exception 'football_penalty_challenge_answer: ماتجاوبش على تحديك أنت';
  end if;
  if v_row.challenged_id is not null and v_row.challenged_id <> v_uid then
    raise exception 'football_penalty_challenge_answer: التحدي ده موجّه لحد تاني';
  end if;
  if v_row.status <> 'open' then
    raise exception 'football_penalty_challenge_answer: التحدي ده اتجاوب عليه خلاص';
  end if;

  -- الحسم: أهداف أكثر يكسب · تعادل → موت مفاجئ مبسّط (قرعة عشوائية موثقة)
  if p_goals > v_row.challenger_goals then
    v_winner := v_uid; v_outcome := 'answered_win';
  elsif p_goals < v_row.challenger_goals then
    v_winner := v_row.challenger_id; v_outcome := 'challenger_win';
  else
    -- موت مفاجئ مبسّط: قرعة عشوائية على السيرفر — موثقة في outcome='coin_flip'
    v_winner := case when random() < 0.5 then v_uid else v_row.challenger_id end;
    v_outcome := 'coin_flip';
  end if;

  update public.football_penalty_challenges
     set challenged_goals = p_goals,
         status = 'done',
         winner_id = v_winner,
         answered_at = now()
   where id = p_challenge_id;

  return jsonb_build_object(
    'id', p_challenge_id,
    'challenger_goals', v_row.challenger_goals,
    'challenged_goals', p_goals,
    'winner_id', v_winner,
    'you_won', (v_winner = v_uid),
    'outcome', v_outcome
  );
end;
$$;

revoke all on function public.football_penalty_challenge_create(int, uuid) from public;
revoke all on function public.football_penalty_challenge_open() from public;
revoke all on function public.football_penalty_challenge_answer(uuid, int) from public;
grant execute on function public.football_penalty_challenge_create(int, uuid) to authenticated;
grant execute on function public.football_penalty_challenge_open() to authenticated;
grant execute on function public.football_penalty_challenge_answer(uuid, int) to authenticated;

COMMIT;
