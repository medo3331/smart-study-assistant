-- ============================================================================
--  db/125-magic-league.sql — دوري Magic الأسبوعي 🏆 (DEV-M3 — جزء تكميلي)
--
--  دوري أسبوعي بنمط Duolingo: ترتيب الطالبين بالكوينز المكتسبة *فعليًا*
--  خلال الأسبوع الحالي (الاثنين هو البداية — date_trunc('week')).
--
--  مصدر الحقيقة: coin_ledger فقط — الكوينز بتتمنح عبر award_coins (db/113)
--  بمصادر مسجلة في coin_source_rules، فالترتيب مبنى على نشاط حقيقي
--  مش على أي كتابة كلاينت. مفيش جداول جديدة — دالتين security definer بس.
--
--  ملاحظة: apply مرة واحدة — الدوال create or replace فتكرارها آمن.
-- ============================================================================

-- ١) لوحة الدوري الأسبوعي — توب النشطين بالكوينز المكتسبة ----------------------
-- security definer عشان تقرا صفوف كل الناس (RLS بيمنع الكلاينت من كده) —
-- نفس نمط weekly_quiz_leaderboard (db/community.sql).
create or replace function public.magic_weekly_league(p_limit int default 20)
returns table (
  rank         bigint,
  user_id      uuid,
  display_name text,
  coins        int,
  study_days   int,
  is_you       boolean
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select
    row_number() over (order by agg.coins desc, agg.study_days desc, agg.user_id) as rank,
    agg.user_id,
    coalesce(nullif(btrim(p.display_name), ''),
             'لاعب #' || left(agg.user_id::text, 4)) as display_name,
    agg.coins,
    agg.study_days,
    (agg.user_id = auth.uid()) as is_you
  from (
    select
      l.user_id,
      coalesce(sum(l.amount) filter (where l.amount > 0), 0)::int as coins,
      count(distinct (l.created_at at time zone 'Africa/Cairo')::date)
        filter (where l.source = 'day_done')::int as study_days
    from public.coin_ledger l
    where l.source_type = 'earn'
      and l.created_at >= date_trunc('week', now())
    group by l.user_id
    having coalesce(sum(l.amount) filter (where l.amount > 0), 0) > 0
  ) agg
  join public.profiles p on p.id = agg.user_id
  order by rank
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

grant execute on function public.magic_weekly_league(int) to authenticated;

-- ٢) ترتيبك أنت في الأسبوع الحالي — حتى لو بره التوب اللي بيتعرض ---------------
-- نفس فكرة my_weekly_best (db/community.sql): نافذة rank() على كل الصفوف.
create or replace function public.my_weekly_league_rank()
returns table (
  rank       bigint,
  coins      int,
  study_days int
)
language sql
security definer
set search_path = public, pg_catalog
stable
as $$
  select
    agg.rnk,
    agg.coins,
    agg.study_days
  from (
    select
      l.user_id,
      coalesce(sum(l.amount) filter (where l.amount > 0), 0)::int as coins,
      count(distinct (l.created_at at time zone 'Africa/Cairo')::date)
        filter (where l.source = 'day_done')::int as study_days,
      row_number() over (
        order by coalesce(sum(l.amount) filter (where l.amount > 0), 0) desc,
                 count(distinct (l.created_at at time zone 'Africa/Cairo')::date) desc,
                 l.user_id
      ) as rnk
    from public.coin_ledger l
    where l.source_type = 'earn'
      and l.created_at >= date_trunc('week', now())
    group by l.user_id
    having coalesce(sum(l.amount) filter (where l.amount > 0), 0) > 0
  ) agg
  where agg.user_id = auth.uid();
$$;

grant execute on function public.my_weekly_league_rank() to authenticated;

revoke all on function public.magic_weekly_league(int) from public, anon;
revoke all on function public.my_weekly_league_rank() from public, anon;
