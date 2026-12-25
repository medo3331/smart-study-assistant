-- جدول الكؤوس المشترك (OSM Magicly) — بيتكتب فيه من محرك المواسم (db/147)
-- وبيتقرأ في صفحة المدير. منشور منفصل عن الـ agents عشان مفيش تعارض.
BEGIN;

create table if not exists public.football_trophies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  club_id uuid not null references public.football_clubs(id) on delete cascade,
  kind text not null,
  season int,
  label text not null,
  created_at timestamptz not null default now()
);

alter table public.football_trophies enable row level security;

drop policy if exists "football_trophies_owner_all" on public.football_trophies;
create policy "football_trophies_owner_all"
  on public.football_trophies for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create index if not exists football_trophies_user_idx
  on public.football_trophies (user_id, created_at desc);

COMMIT;
