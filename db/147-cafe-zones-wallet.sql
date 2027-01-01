-- =====================================================================
-- MAGICLY — Community C48: كافيه المذاكرة — مناطق + محفظة وهمية + قائمة
-- ركن مذاكرة 📚 / لاونج 🛋️ (شطرنج ♟ وماتش ⚽) / منطقة الطاقم
-- + عملة وهمية 🪙: هدية كل ١٠ دقائق مذاكرة، وشراء من القائمة المصرية والأجنبية والأكل
-- =====================================================================

-- ── مناطق الكافيه في الحضور ──────────────────────────────────────────
alter table public.workstation_presence
  add column if not exists zone text not null default 'study'
  check (zone in ('study','lounge')),
  add column if not exists activity text not null default 'study'
  check (activity in ('study','chess','match','chat'));

-- ── توسيع المشروبات المقبولة (قيود الفحص القديمة كانت ٥ مشروبات بس) ──
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.workstation_presence'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%drink%'
  loop
    execute 'alter table public.workstation_presence drop constraint ' || c.conname;
  end loop;
  for c in
    select conname from pg_constraint
    where conrelid = 'public.cafe_orders'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%drink%'
  loop
    execute 'alter table public.cafe_orders drop constraint ' || c.conname;
  end loop;
end $$;

alter table public.workstation_presence
  add constraint workstation_presence_drink_check
  check (drink in ('qahwa','shay','karak','sahlab','hibiscus','tamarind','mango','sugarcane','mintlemon','orange','water','espresso','cappuccino','latte','americano','mocha','matcha','hotchocolate','nescafe','smoothie','milkshake','soda'));

-- ── الطلبات: صنف من القائمة (مشروب أو أكل) ──────────────────────────
alter table public.cafe_orders
  add column if not exists menu_item text,
  add column if not exists kind text not null default 'drink' check (kind in ('drink','food'));

alter table public.cafe_orders
  add constraint cafe_orders_drink_check
  check (drink in ('qahwa','shay','karak','sahlab','hibiscus','tamarind','mango','sugarcane','mintlemon','orange','water','espresso','cappuccino','latte','americano','mocha','matcha','hotchocolate','nescafe','smoothie','milkshake','soda')
         or menu_item is not null);

-- ── المحفظة الوهمية للكافيه ──────────────────────────────────────────
create table if not exists public.cafe_wallets (
  user_id     uuid        primary key references auth.users(id) on delete cascade,
  coins       integer     not null default 100 check (coins >= 0),
  reward_tier integer     not null default 0 check (reward_tier >= 0),
  updated_at  timestamptz not null default now()
);

alter table public.cafe_wallets enable row level security;

drop policy if exists "cafe_wallets_select_own" on public.cafe_wallets;
create policy "cafe_wallets_select_own" on public.cafe_wallets
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "cafe_wallets_insert_own" on public.cafe_wallets;
create policy "cafe_wallets_insert_own" on public.cafe_wallets
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "cafe_wallets_update_own" on public.cafe_wallets;
create policy "cafe_wallets_update_own" on public.cafe_wallets
  for update to authenticated using (user_id = auth.uid());
