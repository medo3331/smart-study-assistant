-- ============================================================================
-- 139 — CLUB MANAGEMENT (جزء ١) 🏋️ (Magic Football Universe — Phase 3)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- تطوير اللاعبين — قلب إدارة النادي:
--   ١) football_training_log — سجل جلسات التدريب (للإحصائيات والحد اليومي).
--   ٢) football_train(p_player_id, p_stat) — تدريب لاعب على سمّة معينة:
--      تكلفة كوينز من السيرفر، السمّة بتزيد ١–٣ (حد أقصى ٩٩)، والـ Overall
--      بيزيد ١ لكل جلسة — ومفيش تدريب بعد ما اللاعب يوصل الـ Potential.
--   ٣) football_scout_youth() — أكاديمية الناشئين: بتدفع ١٥٠ كوين، السيرفر
--      بيولّد لاعب شباب (١٦–١٨ سنة) بـ Potential عالي — والندرة العالية
--      احتمالها قليل (الموهبة النادرة إحساسها أحلى).
--
-- 💰 نفس عقد الاقتصاد: الخصم مباشر جوه الدوال (مبالغ متغيرة من قواعد
--    السيرفر) — مفيش أي مصدر كسب جديد (P1/P2 فضّلت الاستهلاك بس).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) football_training_log — سجل التدريب
-- ----------------------------------------------------------------------------
create table if not exists public.football_training_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  player_id  uuid not null references public.football_players(id) on delete cascade,
  stat       text not null check (stat in ('spd','sho','dri','pas','def','phy','gk')),
  gain       int  not null check (gain between 1 and 3),
  cost       int  not null check (cost > 0),
  created_at timestamptz not null default now()
);

create index if not exists football_training_user_idx
  on public.football_training_log (user_id, created_at desc);

alter table public.football_training_log enable row level security;

drop policy if exists "football_training_owner_all" on public.football_training_log;
create policy "football_training_owner_all"
  on public.football_training_log
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- ٢) football_train — تدريب لاعب (سيرفر-أوثوريتيتيف)
--    التكلفة بتعتمد على مستوى اللاعب: ١٠٠ كوين + ٥ لكل نقطة Overall فوق ٥٠
--    (تطوير النجوم أغلى — بتوازن الاقتصاد)
-- ----------------------------------------------------------------------------
create or replace function public.football_train(p_player_id uuid, p_stat text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_p     public.football_players%rowtype;
  v_cost  int;
  v_gain  int;
  v_attrs jsonb;
  v_stat_val int;
  v_balance int;
begin
  if v_uid is null then
    raise exception 'football_train: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_train: الزائر مايدربش — سجّل حساب';
  end if;
  if p_stat not in ('spd','sho','dri','pas','def','phy','gk') then
    raise exception 'football_train: سمة مش معروفة: %', p_stat;
  end if;

  select pl.* into v_p
    from public.football_players pl
    join public.football_clubs c on c.id = pl.club_id
   where pl.id = p_player_id and c.user_id = v_uid;
  if not found then
    raise exception 'football_train: اللاعب مش عندك';
  end if;

  -- إمكانيات اللاعب: مفيش تطوير بعد الـ Potential
  if v_p.overall >= v_p.potential then
    raise exception 'football_train: % وصل إمكانياته القصوى (%) — جيب لاعبين شباب أحسن',
      v_p.name, v_p.potential;
  end if;

  v_cost := 100 + greatest(0, v_p.overall - 50) * 5;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_train: الرصيد مش كفاية (معاك % والتدريب %)', v_balance, v_cost;
  end if;

  -- الكسب: ١–٣ نقاط، السمّة متعدّيش ٩٩
  v_gain := 1 + floor(random() * 3)::int;
  v_stat_val := coalesce((v_p.attrs ->> p_stat)::int, v_p.overall);
  v_gain := least(v_gain, 99 - v_stat_val);

  v_attrs := jsonb_set(v_p.attrs, array[p_stat], to_jsonb(v_stat_val + v_gain));

  update public.football_players
     set attrs = v_attrs,
         overall = least(v_p.potential, v_p.overall + 1),
         value = v_p.value + 25,
         salary = greatest(2, ceil((v_p.value + 25) / 50.0)::int)
   where id = v_p.id;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_train', -v_cost, 'spend', v_p.id::text,
          jsonb_build_object('stat', p_stat, 'gain', v_gain));

  insert into public.football_training_log (user_id, player_id, stat, gain, cost)
  values (v_uid, v_p.id, p_stat, v_gain, v_cost);

  return jsonb_build_object(
    'gain', v_gain, 'stat', p_stat, 'cost', v_cost,
    'overall', least(v_p.potential, v_p.overall + 1),
    'potential', v_p.potential,
    'balance', v_balance - v_cost
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- ٣) football_scout_youth — أكاديمية الناشئين (١٥٠ كوين للاستكشاف)
--    لاعب شباب ١٦–١٨ سنة بـ Potential عالي — الموهبة النادرة ممكنة
-- ----------------------------------------------------------------------------
create or replace function public.football_scout_youth()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_uid    uuid := auth.uid();
  v_club   uuid;
  v_cost   int := 150;
  v_roll   numeric;
  v_rarity text;
  v_pos    text;
  v_positions text[] := array['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
  v_band   int[];
  v_old    int;
  v_new_overall int;
  v_pid    uuid;
  v_name   text;
  v_balance int;
begin
  if v_uid is null then
    raise exception 'football_scout_youth: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'football_scout_youth: الزائر مايكشفش مواهب — سجّل حساب';
  end if;

  select id into v_club from public.football_clubs where user_id = v_uid;
  if v_club is null then
    raise exception 'football_scout_youth: معكش نادي';
  end if;

  insert into public.coin_wallets (user_id) values (v_uid)
    on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = v_uid for update;

  select coalesce(sum(amount), 0)::int into v_balance
    from public.coin_ledger where user_id = v_uid;
  if v_balance < v_cost then
    raise exception 'football_scout_youth: الرصيد مش كفاية (معاك % والكشاف %)', v_balance, v_cost;
  end if;

  -- الموهبة: الأغلب عادي، والموهبة النادرة احتمالها قليل
  v_roll := random();
  v_rarity := case
    when v_roll < 0.55 then 'common'
    when v_roll < 0.85 then 'uncommon'
    when v_roll < 0.97 then 'rare'
    else 'epic'
  end;
  v_pos := v_positions[1 + floor(random() * array_length(v_positions, 1))::int];

  -- التوليد بنفس مولّد البطاقات، ثم تحويله لموهبة شباب:
  -- Overall أقل (بداية صغيرة) لكن Potential أعلى بكتير (هو المستقبل)
  v_pid := public.football_spawn_player(v_club, v_rarity, v_pos);

  v_band := public.football_rarity_band(v_rarity);
  select overall into v_old from public.football_players where id = v_pid;
  v_new_overall := greatest(v_band[1] - 12, v_old - 12);

  update public.football_players
     set age = 16 + floor(random() * 3)::int,
         overall = v_new_overall,
         potential = least(99, v_new_overall + 14 + floor(random() * 12)::int),
         value = public.football_rarity_price(v_rarity),
         salary = greatest(2, ceil(public.football_rarity_price(v_rarity) / 50.0)::int)
   where id = v_pid
  returning name into v_name;

  insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)
  values (v_uid, 'football_scout', -v_cost, 'spend', v_pid::text,
          jsonb_build_object('player', v_name, 'rarity', v_rarity));

  return jsonb_build_object('player_id', v_pid, 'name', v_name, 'rarity', v_rarity, 'cost', v_cost, 'balance', v_balance - v_cost);
end;
$$;

revoke all on function public.football_train(uuid, text) from public;
revoke all on function public.football_scout_youth() from public;

grant execute on function public.football_train(uuid, text) to authenticated;
grant execute on function public.football_scout_youth() to authenticated;

COMMIT;
