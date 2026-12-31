-- =====================================================================
-- MAGICLY — Community C43: ورشة العمل (Workstation / كافيه المذاكرة)
-- لوحة حضور حيّة للطلاب اللي بيذاكروا دلوقتي — من غير كلام
-- =====================================================================

create table if not exists public.workstation_presence (
  user_id     uuid        primary key references auth.users(id) on delete cascade,
  subject     text        not null default 'عام' check (char_length(btrim(subject)) between 1 and 40),
  status      text        not null default 'studying' check (status in ('studying','break')),
  joined_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.workstation_presence enable row level security;

-- اللوحة ظاهرة للمسجلين ( discovery )
drop policy if exists "workstation_select_authed" on public.workstation_presence;
create policy "workstation_select_authed" on public.workstation_presence
  for select to authenticated using (true);

-- كل طالب بيتحكم في حضوره هو بس
drop policy if exists "workstation_insert_own" on public.workstation_presence;
create policy "workstation_insert_own" on public.workstation_presence
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "workstation_update_own" on public.workstation_presence;
create policy "workstation_update_own" on public.workstation_presence
  for update to authenticated using (user_id = auth.uid());
drop policy if exists "workstation_delete_own" on public.workstation_presence;
create policy "workstation_delete_own" on public.workstation_presence
  for delete to authenticated using (user_id = auth.uid());

create index if not exists workstation_seen_idx on public.workstation_presence(last_seen_at desc);

revoke all on public.workstation_presence from anon;
grant select, insert, update, delete on public.workstation_presence to authenticated;
