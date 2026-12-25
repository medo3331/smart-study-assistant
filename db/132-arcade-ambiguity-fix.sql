-- ============================================================================
-- db/132 — فيكس: arcade_submit_score بيفشل بـ «column reference "xp" is ambiguous»
--
-- نفس عيلة أخطاء الغموض (db/119 و db/130):
--   RETURNS TABLE(xp integer, ...) بيعمل متغير plpgsql اسمه xp، وسطر
--   «returning xp, best_score into ...» بقى غامض بين عمود game_profiles.xp
--   والمتغير xp → كل نداء arcade_submit_score كان بيفشل (400) —
--   يعني نتايج كل الألعاب (Run/Memory/Quiz...) مكانش بتتسجل خالص.
--
-- الحل: تأهيل أعمدة الـ RETURNING باسم الجدول (game_profiles.xp).
-- ============================================================================

create or replace function public.arcade_submit_score(
  p_game  text,
  p_score integer,
  p_won   boolean default false
)
returns table (
  xp           integer,
  level        integer,
  best         integer,
  is_record    boolean,
  coins        integer,
  achievements text[],
  message      text
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid  uuid := auth.uid();
  v_gain integer;
  v_xp   integer;
  v_best integer;
  v_rec  boolean;
  v_coins integer := 0;
  v_new  text[] := '{}';
  v_id   text;
begin
  if v_uid is null then
    raise exception 'arcade_submit_score: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'arcade_submit_score: الزائر مايلعبش للرصيد — سجّل حساب';
  end if;

  -- clamp: النتيجة بين 0 و ١٠٠ ألف — الواجهة ماتبعتش XP خالص
  p_score := greatest(0, least(coalesce(p_score, 0), 100000));

  -- XP محسوب على السيرفر: فوز = ٦٠، خسارة حسب النتيجة (٥–٤٠)
  v_gain := case when p_won then 60
                 else greatest(5, least(40, p_score / 10)) end;

  insert into public.game_profiles (user_id, game_id, xp, best_score, plays, wins)
    values (v_uid, p_game, v_gain, p_score, 1, case when p_won then 1 else 0 end)
  on conflict (user_id, game_id) do update set
      xp         = public.game_profiles.xp + excluded.xp,
      best_score = greatest(public.game_profiles.best_score, excluded.best_score),
      plays      = public.game_profiles.plays + 1,
      wins       = public.game_profiles.wins + case when p_won then 1 else 0 end,
      updated_at = now()
  -- ⚠️ الأعمدة متأهلة باسم الجدول — لوحدها بتتعارض مع متغير RETURNS TABLE (xp)
  returning game_profiles.xp, game_profiles.best_score into v_xp, v_best;

  v_rec := p_score > 0 and p_score >= v_best;

  -- أول فوز في اليوم لكل لعبة = ٥ كوين (ref_id يومي بيمنع التكرار)
  if p_won then
    begin
      select awarded into v_coins
        from public.award_coins('arcade_win', p_game || ':' || public.cairo_day()::text);
    exception when others then
      v_coins := 0; -- مصدر معطل — مافيش كوينز بس الجولة تتسجل
    end;
  end if;

  -- فتح الإنجازات من حالة البروفايل (سيرفر-أوثوريتيتيف) — كل واحد مرة واحدة
  for v_id in
    select a.id from (values
      ('arcade_first_win',  p_won),
      ('arcade_wins_10',    (select wins >= 10  from public.game_profiles where user_id = v_uid and game_id = p_game)),
      ('arcade_plays_25',   (select plays >= 25 from public.game_profiles where user_id = v_uid and game_id = p_game)),
      ('arcade_best_500',   (select best_score >= 500 from public.game_profiles where user_id = v_uid and game_id = p_game)),
      ('arcade_level_5',    public.arcade_level(v_xp) >= 5),
      ('arcade_level_12',   public.arcade_level(v_xp) >= 12)
    ) as a(id, unlocked)
    where a.unlocked
  loop
    insert into public.game_achievements (user_id, achievement_id, game_id)
      values (v_uid, v_id, p_game)
    on conflict (user_id, achievement_id) do nothing;
    if found then
      v_new := v_new || v_id;
      begin
        perform public.award_coins('achievement', 'arcade:' || v_id);
      exception when others then
        null; -- إنجاز متسجل حتى لو مكافأته معطلة
      end;
    end if;
  end loop;

  return query select v_xp, public.arcade_level(v_xp), v_best, v_rec, v_coins, v_new,
    case when array_length(v_new, 1) > 0 then 'إنجاز جديد! 🏅'
         when v_rec then 'رقم قياسي جديد! 🎉'
         when p_won then 'فوز! 💪'
         else 'تم تسجيل النتيجة' end;
end; $$;

revoke all on function public.arcade_submit_score(text, integer, boolean) from public, anon;
grant execute on function public.arcade_submit_score(text, integer, boolean) to authenticated;

notify pgrst, 'reload schema';
