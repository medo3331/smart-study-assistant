-- ===========================================================================
-- MAGICLY — C28 — تجميد السلسلة (Streak Freeze) — النسخة الصح
-- ---------------------------------------------------------------------------
-- «تجميد السلسلة» القديم اتشال (P0) لأنه كان بياخد XP من غير أي صف في
-- الداتابيز ولا منطق بيحترم التجميد. النسخة دي كاملة:
--   1) profiles.streak_freezes — عدد التجميدات المملوكة (سقف 2، سيرفر-أوثوريتاتيف)
--   2) _streak_freeze_buy() — شراء بـ 200 XP (SECURITY DEFINER، فشل مغلق)
--   3) _streak_apply() — غياب يوم واحد بيتم تغطيته بتجميد مشترى بدل كسر السلسلة
-- ===========================================================================

alter table public.profiles add column if not exists streak_freezes int not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_streak_freezes_cap'
  ) then
    alter table public.profiles
      add constraint profiles_streak_freezes_cap check (streak_freezes between 0 and 2);
  end if;
end $$;

-- ── الشراء: 200 XP → تجميد واحد (بسقف 2) ───────────────────────────────────
create or replace function public._streak_freeze_buy()
returns table(new_xp integer, freezes integer)
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_uid     uuid := auth.uid();
  v_xp      int;
  v_freezes int;
begin
  if v_uid is null then
    raise exception '_streak_freeze_buy: not authenticated';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception '_streak_freeze_buy: anonymous not allowed';
  end if;

  select coalesce(p.xp, 0), coalesce(p.streak_freezes, 0)
    into v_xp, v_freezes
    from public.profiles p
   where p.id = v_uid
   for update;
  if not found then
    raise exception '_streak_freeze_buy: profile not found';
  end if;

  if v_freezes >= 2 then
    raise exception '_streak_freeze_buy: cap reached';
  end if;
  if v_xp < 200 then
    raise exception '_streak_freeze_buy: need 200 xp';
  end if;

  perform set_config('app.xp_bypass', 'on', true);
  update public.profiles
     set xp = greatest(0, coalesce(xp, 0) - 200),
         streak_freezes = coalesce(streak_freezes, 0) + 1
   where id = v_uid;
  perform set_config('app.xp_bypass', 'off', true);

  return query select v_xp - 200, v_freezes + 1;
end;
$function$;

revoke execute on function public._streak_freeze_buy() from anon;
grant execute on function public._streak_freeze_buy() to authenticated;

-- ── احترام التجميد في تطبيق السلسلة ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._streak_apply(p_uid uuid)
 RETURNS TABLE(streak integer, grew boolean, last_study_day date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path to 'public', 'pg_catalog'
AS $function$
declare
  v_today   date := public.cairo_day();
  v_streak  int;
  v_last    date;
  v_new     int;
  v_freezes int := 0;
  v_bonus_xp int := 0;
begin
  if p_uid is null then
    raise exception '_streak_apply: p_uid required';
  end if;

  select coalesce(p.streak, 0), p.last_study_day, coalesce(p.streak_freezes, 0)
    into v_streak, v_last, v_freezes
    from public.profiles p
   where p.id = p_uid
   for update;

  if not found then
    raise exception '_streak_apply: profile not found';
  end if;

  if v_last is not null and v_last >= v_today then
    return query select v_streak, false, v_last;
    return;
  end if;

  if v_last is not null and v_last = v_today - 1 then
    v_new := greatest(coalesce(v_streak, 0), 0) + 1;
  elsif v_last is not null and v_last = v_today - 2 and v_freezes > 0 then
    /* ── تجميد السلسلة (C28): غياب يوم واحد عنده تجميد مشترى = السلسلة مستمرة.
       التجميد بيتصرف هنا تلقائيًا (consume) — مش بيتخزن ولا بيرجع. ── */
    v_new := greatest(coalesce(v_streak, 0), 0) + 1;
    update public.profiles
       set streak_freezes = streak_freezes - 1
     where id = p_uid;
  else
    v_new := 1;
  end if;

  perform set_config('app.streak_bypass', 'on', true);
  update public.profiles
     set streak = v_new,
         last_study_day = v_today
   where id = p_uid;
  perform set_config('app.streak_bypass', 'off', true);

  /* ── مكافآت اليوم (زي db/43) ── */
  if v_new >= 2 then
    begin
      perform public.award_coins('streak_day', v_today::text);
    exception when others then
      null;
    end;
  end if;

  /* ── محطات السلسلة (Phase 2) ──
     Coins من جدول القواعد عبر award_coins، وXP هنا مباشرة.
     كل حاجة ملفوفة في begin/exception: مصدر لسه مش مهيّأ مايكسرش تسجيل اليوم. */
  if v_new % 3 = 0 then
    begin
      perform public.award_coins('streak_tier_3', v_today::text);
    exception when others then
      null;
    end;
    v_bonus_xp := v_bonus_xp + 15;
  end if;

  if v_new % 7 = 0 then
    begin
      perform public.award_coins('perfect_week', v_today::text);
    exception when others then
      null;
    end;
    v_bonus_xp := v_bonus_xp + 50;
  end if;

  if v_new % 30 = 0 then
    begin
      perform public.award_coins('streak_tier_30', v_today::text);
    exception when others then
      null;
    end;
    v_bonus_xp := v_bonus_xp + 200;
  end if;

  if v_bonus_xp > 0 then
    perform set_config('app.xp_bypass', 'on', true);
    update public.profiles
       set xp = greatest(0, coalesce(xp, 0) + v_bonus_xp)
     where id = p_uid;
    perform set_config('app.xp_bypass', 'off', true);
  end if;

  return query select v_new, true, v_today;
end;
$function$;
