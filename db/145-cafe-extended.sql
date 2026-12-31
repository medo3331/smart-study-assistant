-- =====================================================================
-- MAGICLY — Community C45: كافيه المذاكرة — طلبيات الويتر + ديكورات + فعاليات
-- =====================================================================

-- ── طلبيات الويتر ───────────────────────────────────────────────────
create table if not exists public.cafe_orders (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users(id) on delete cascade,
  drink      text        not null check (drink in ('qahwa','shay','nescafe','orange','water')),
  status     text        not null default 'pending' check (status in ('pending','served')),
  created_at timestamptz not null default now(),
  served_at  timestamptz
);

alter table public.cafe_orders enable row level security;

drop policy if exists "cafe_orders_select_own" on public.cafe_orders;
create policy "cafe_orders_select_own" on public.cafe_orders
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "cafe_orders_insert_own" on public.cafe_orders;
create policy "cafe_orders_insert_own" on public.cafe_orders
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "cafe_orders_update_own" on public.cafe_orders;
create policy "cafe_orders_update_own" on public.cafe_orders
  for update to authenticated using (user_id = auth.uid());

create index if not exists cafe_orders_pending_idx on public.cafe_orders(status, created_at);

-- ── إعدادات الكافيه (ديكور الموسمين) — القراءة للمسجلين، الكتابة للأدمن بس ──
create table if not exists public.cafe_settings (
  key   text primary key,
  value text not null
);

alter table public.cafe_settings enable row level security;

drop policy if exists "cafe_settings_select_authed" on public.cafe_settings;
create policy "cafe_settings_select_authed" on public.cafe_settings
  for select to authenticated using (true);

insert into public.cafe_settings (key, value) values ('decor', 'auto')
on conflict (key) do nothing;

-- ── فعاليات الكافيه ──────────────────────────────────────────────────
create table if not exists public.cafe_events (
  id          uuid        primary key default gen_random_uuid(),
  title       text        not null check (char_length(btrim(title)) between 1 and 80),
  description text,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  created_by  uuid        references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

alter table public.cafe_events enable row level security;

drop policy if exists "cafe_events_select_authed" on public.cafe_events;
create policy "cafe_events_select_authed" on public.cafe_events
  for select to authenticated using (true);

create index if not exists cafe_events_time_idx on public.cafe_events(starts_at, ends_at);
