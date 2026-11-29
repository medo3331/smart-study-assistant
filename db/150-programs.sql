-- ============================================================================
-- 150 — برامج التدريب الأسبوعية (OSM-style) 📋 (Magic Football Universe)
-- التاريخ: ديسمبر ٢٠٢٦
--
--   ١) football_training_programs — برنامج الأسبوع لكل نادي (غيابه = balanced).
--   ٢) football_program_set(p_program) — تحديد برنامج الأسبوع.
--   ٣) football_train_program(p_player_id, p_stat) — جلسة تدريب تحت البرنامج:
--      نفس قواعد football_train (db/139 + OSM-core في db/146) بالظبط —
--      التكلفة من السيرفر (١٠٠ + ٥×(Overall-٥٠) مع خصم أرض التدريب)،
--      الكسب ١–٣، وقف عند الـ Potential، الإرهاق <٤٠ يقيد الكسب لـ١،
--      والتدريب بياخصم ٣ من اللياقة — **+ تأثير البرنامج**:
--        attacking → مكسب +١ إضافي على spd/sho/dri
--        defensive → مكسب +١ إضافي على def/phy/gk
--        fitness   → الكلفة -٢٥٪ (حد أدنى ٥٠) من غير مكسب إضافي
--        balanced  → زي ما هو.
--      سقف أسبوعي: ٣٠ جلسة برنامج لكل نادي — العدّ من coin_ledger
--      (source 'football_train_program') بفلتر زمني على week_started_at
--      (أبسط من جدول عداد جديد — واللف الأسبوعي تلقائي).
--   ٤) football_program_get() — البرنامج الحالي + الجلسات المتبقية + التأثير نصًا.
--
-- ⚠️ football_train الموجودة في db/139/146 متبقّية زي ما هي بالظبط —
--    الدالة الجديدة مستقلة (منطقها منسوخ معدّل) ومفيش أي تعديل عليها.
-- 💰 نفس عقد الاقتصاد: الخصم جوه coin_ledger (spend) — مفيش award_coins هنا.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_training_programs — برنامج الأسبوع (RLS مالك-بس)
-- ----------------------------------------------------------------------------
create table if not exists public.football_training_programs (
  club_id         uuid primary key references public.football_clubs(id) on delete cascade,
  program         text not null default 'balanced'
                    check (program in ('balanced','attacking','defensive','fitness')),
  week_started_at timestamptz not null default now()
);

alter table public.football_training_programs enable row level security;

drop policy if exists "football_training_programs_owner_all" on public.football_training_programs;
create policy "football_training_programs_owner_all"
  on public.football_training_programs
  for all
  using (
    exists (
      select 1 from public.football_clubs c
       where c.id = club_id and c.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.football_clubs c
       where c.id = club_id and c.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- سجل التدريب المشترك (db/139): بنوسّع قيد الكسب لـ ١–٤ عشان بونص البرنامج
-- (+١) يدخل في نفس السجل — التدريب العادي متأثرش (كسبه أقصاه ٣ زي ما هو)
-- ----------------------------------------------------------------------------
alter table public.football_training_log drop constraint if exists football_training_log_gain_check;
alter table public.football_training_log
  add constraint football_training_log_gain_check check (gain between 1 and 4);

-- ----------------------------------------------------------------------------
-- ٢) football_program_set — تحديد برنامج الأسبوع (غياب الصف = balanced)
--    لو الأسبوع القديم عدّى (٧ أيام) اللف بيرجّع العدّاد لصفر تلقائيًا.
-- ----------------------------------------------------------------------------
create or replace function public.football_program_set(p_program text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_week    timestamptz;
  v_used    int;
begin
  if v_uid is null then
    raise exception 'football_program_set: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_program_set: الزائر ماليحددش برنامج — سجّل حساب';
  end if;
  if p_program not in ('balanced','attacking','defensive','fitness') then
    raise exception 'football_program_set: برنامج مش معروف: %', p_program;
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_program_set: معكش نادي';
  end if;

  insert into public.football_training_programs (club_id, program, week_started_at)
  values (v_club, p_program, now())
  on conflict (club_id) do update
    set program = excluded.program,
        week_started_at = case
          when public.football_training_programs.week_started_at < now() - interval '7 days'
            then excluded.week_started_at
          else public.football_training_programs.week_started_at end
  returning week_started_at into v_week;

  -- جلسات الأسبوع الحالي المستخدمة (من سجل الكوينز — source البرنامج)
  select count(*)::int into v_used
    from public.coin_ledger
   where user_id = v_uid
     and source = 'football_train_program'
     and created_at >= v_week;

  return jsonb_build_object(
    'program', p_program,
    'week_started_at', v_week,
    'sessions_used', v_used,
    'sessions_left', 30 - v_used
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- ٣) football_train_program — جلسة تدريب تحت البرنامج (منطق football_train
--    منسوخ معدّل — الدالة الأصلية في db/139/146 متبقّية زي ما هي)
-- ----------------------------------------------------------------------------
create or replace function public.football_train_program(p_player_id uuid, p_stat text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid      uuid := auth.uid();
  v_club     uuid;
  v_p        public.football_players%rowtype;
  v_prog     public.football_training_programs%rowtype;
  v_program  text;
  v_week     timestamptz;
  v_used     int;
  v_cost     int;
  v_base     int;
  v_gain     int;
  v_bonus    int := 0;
  v_attrs    jsonb;
  v_stat_val int;
  v_balance  int;
  v_disc     numeric;
begin
  if v_uid is null then
    raise exception 'football_train_program: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_train_program: الزائر مايدربش — سجّل حساب';
  end if;
  if p_stat not in ('spd','sho','dri','pas','def','phy','gk') then
    raise exception 'football_train_program: سمة مش معروفة: %', p_stat;
  end if;

  select c.id into v_club
    from public.football_players pl
    join public.football_clubs c on c.id = pl.club_id
   where pl.id = p_player_id and c.user_id = v_uid;
  if v_club is null then
    raise exception 'football_train_program: اللاعب مش عندك';
  end if;
  perform public.football_state_refresh(v_club);
  select * into v_p from public.football_players where id = p_player_id;

  -- إمكانيات اللاعب: مفيش تطوير بعد الـ Potential (نفس football_train)
  if v_p.overall >= v_p.potential then
    raise exception 'football_train_program: % وصل إمكانياته القصوى (%) — جيب لاعبين شباب أحسن',
      v_p.name, v_p.potential;
  end if;

  -- البرنامج الحالي — غيابه = balanced، ولو الأسبوع عدّى بيلف تلقائي
  select * into v_prog from public.football_training_programs where club_id = v_club;
  if not found then
    v_program := 'balanced';
    v_week := now();
    v_used := 0;
  else
    if v_prog.week_started_at < now() - interval '7 days' then
      update public.football_training_programs
         set week_started_at = now()
       where club_id = v_club;
      v_week := now();
    else
      v_week := v_prog.week_started_at;
    end if;
    v_program := v_prog.program;
    select count(*)::int into v_used
      from public.coin_ledger
     where user_id = v_uid
       and source = 'football_train_program'
       and created_at >= v_week;
  end if;

  -- السقف الأسبوعي: ٣٠ جلسة برنامج لكل نادي
  if v_used >= 30 then
    raise exception 'football_train_program: خلصت جلسات البرنامج للأسبوع (%/٣٠) — الاستنى الأسبوع الجاي', v_used;
  end if;

  -- التكلفة من السيرفر — نفس معادلة football_train (١٠٠ + ٥×(Overall-٥٠))
  -- مع خصم أرض التدريب ٨٪/مستوى — حد أدنى ٥٠
  v_disc := 1 - 0.08 * public.football_facility_level(v_club, 'training_ground');
  v_base := greatest(50, round((100 + greatest(0, v_p.overall - 50) * 5) * v_disc)::int);
  -- تأثير fitness: كلفة -٢٥٪ (حد أدنى ٥٠) — من غير مكسب إضافي
  if v_program = 'fitness' then
    v_cost := greatest(50, round(v_base * 0.75)::int);
  else
    v_cost := v_base;
  end if;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_train_program: الرصيد مش كفاية (معاك % والتدريب %)', v_balance, v_cost;
  end if;

  -- الكسب: نفس قواعد football_train — ١–٣، الإرهاق <٤٠ يقيد الكسب لـ١
  v_gain := 1 + floor(random() * 3)::int;
  if coalesce(v_p.fatigue, 100) < 40 then v_gain := least(v_gain, 1); end if;

  -- تأثير البرنامج: بونص +١ على سمات البرنامج (fitness/balanced مفيش)
  if v_program = 'attacking' and p_stat in ('spd','sho','dri') then
    v_gain := v_gain + 1;
    v_bonus := 1;
  elsif v_program = 'defensive' and p_stat in ('def','phy','gk') then
    v_gain := v_gain + 1;
    v_bonus := 1;
  end if;

  -- السمّة متعدّيش ٩٩
  v_stat_val := coalesce((v_p.attrs ->> p_stat)::int, v_p.overall);
  v_gain := least(v_gain, 99 - v_stat_val);

  v_attrs := jsonb_set(v_p.attrs, array[p_stat], to_jsonb(v_stat_val + v_gain));

  update public.football_players
     set attrs = v_attrs,
         overall = least(v_p.potential, v_p.overall + 1),
         value = v_p.value + 25,
         salary = greatest(2, ceil((v_p.value + 25) / 50.0)::int)
   where id = v_p.id;

  -- OSM-core: التدريب بياخد من طاقة اللاعب ٣
  update public.football_players
     set fatigue = greatest(10, coalesce(fatigue, 100) - 3)
   where id = v_p.id;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_train_program', -v_cost, 'spend', v_p.id::text,
          jsonb_build_object('stat', p_stat, 'gain', v_gain, 'bonus', v_bonus, 'program', v_program));

  insert into public.football_training_log (user_id, player_id, stat, gain, cost)
  values (v_uid, v_p.id, p_stat, v_gain, v_cost);

  return jsonb_build_object(
    'gain', v_gain, 'stat', p_stat, 'cost', v_cost,
    'overall', least(v_p.potential, v_p.overall + 1),
    'potential', v_p.potential,
    'balance', v_balance - v_cost,
    'program', v_program,
    'bonus', v_bonus,
    'sessions_used', v_used + 1,
    'sessions_left', 30 - v_used - 1
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- ٤) football_program_get — البرنامج الحالي + جلسات الأسبوع + التأثير نصًا
-- ----------------------------------------------------------------------------
create or replace function public.football_program_get()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid     uuid := auth.uid();
  v_club    uuid;
  v_prog    public.football_training_programs%rowtype;
  v_program text;
  v_week    timestamptz;
  v_used    int;
  v_effect  text;
begin
  if v_uid is null then
    raise exception 'football_program_get: لازم تكون داخل بحسابك';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_program_get: معكش نادي';
  end if;

  select * into v_prog from public.football_training_programs where club_id = v_club;
  if not found then
    -- غياب البرنامج = balanced
    v_program := 'balanced';
    v_week := now();
    v_used := 0;
  elsif v_prog.week_started_at < now() - interval '7 days' then
    -- أسبوع عدّى — العدّاد بيرجع صفر (لف تلقائي)
    v_program := v_prog.program;
    v_week := now();
    v_used := 0;
  else
    v_program := v_prog.program;
    v_week := v_prog.week_started_at;
    select count(*)::int into v_used
      from public.coin_ledger
     where user_id = v_uid
       and source = 'football_train_program'
       and created_at >= v_week;
  end if;

  v_effect := case v_program
    when 'attacking' then '+١ مكسب إضافي على السرعة/التسديد/المراوغة'
    when 'defensive' then '+١ مكسب إضافي على الدفاع/القوة/الحراسة'
    when 'fitness'   then 'كلفة التدريب -٢٥٪ (حد أدنى ٥٠) — من غير مكسب إضافي'
    else 'تدريب متوازن — زي القواعد العادية من غير بونص'
  end;

  return jsonb_build_object(
    'program', v_program,
    'week_started_at', v_week,
    'sessions_used', v_used,
    'sessions_left', 30 - v_used,
    'effect', v_effect
  );
end;
$$;

revoke all on function public.football_program_set(text) from public;
revoke all on function public.football_train_program(uuid, text) from public;
revoke all on function public.football_program_get() from public;

grant execute on function public.football_program_set(text) to authenticated;
grant execute on function public.football_train_program(uuid, text) to authenticated;
grant execute on function public.football_program_get() to authenticated;

COMMIT;
