-- =====================================================================
-- MAGICLY — Community C49: كافيه المذاكرة — كوميكس + مزاج يتحسن + أجواء مصرية
-- نكت بين الشخصيات (cafe_reactions kind = joke) + جداول الكوميكس للأدمن
-- =====================================================================

-- أضف نوع "نكتة" لتحيات الكافيه
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.cafe_reactions'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute 'alter table public.cafe_reactions drop constraint ' || c.conname;
  end loop;
end $$;

alter table public.cafe_reactions
  add constraint cafe_reactions_kind_check
  check (kind in ('wave','encourage','coffee','joke'));

-- كوميكسات الأدمن (تظهر عشوائيًا فوق الشخصيات في الكافيه)
create table if not exists public.cafe_comics (
  id          uuid        primary key default gen_random_uuid(),
  title       text        not null check (char_length(btrim(title)) between 1 and 80),
  body        text        not null check (char_length(btrim(body)) between 1 and 280),
  emoji       text        not null default '😂',
  is_active   boolean     not null default true,
  created_by  uuid        references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

alter table public.cafe_comics enable row level security;

drop policy if exists "cafe_comics_select_authed" on public.cafe_comics;
create policy "cafe_comics_select_authed" on public.cafe_comics
  for select to authenticated using (is_active = true);
drop policy if exists "cafe_comics_insert_admin" on public.cafe_comics;
create policy "cafe_comics_insert_admin" on public.cafe_comics
  for insert to authenticated with check (true); -- الأدمن يضبطها لاحقًا

create index if not exists cafe_comics_active_idx on public.cafe_comics(is_active, created_at desc);
