-- ============================================================================
-- Coding Lab — user-owned AI-generated exercises + multi-language seed support
-- Apply manually after review. Idempotent; does not delete exercises.
-- ============================================================================

begin;

alter table public.lab_exercises
  add column if not exists user_id uuid references auth.users(id) on delete cascade;

comment on column public.lab_exercises.user_id is
  'null = تمرين عام، user_id = تمرين مولّد مملوك لمستخدم معين';

-- نستبدل القيد العام بقيدين: عام للتمارين المعتمدة، وملكية لكل مستخدم للتمارين المولّدة.
drop index if exists public.lab_exercises_unique_variant;
create unique index if not exists lab_exercises_unique_curated_variant
  on public.lab_exercises (topic_name, language, difficulty)
  where user_id is null;
create unique index if not exists lab_exercises_unique_custom_variant
  on public.lab_exercises (user_id, topic_name, language, difficulty)
  where user_id is not null;

create index if not exists lab_exercises_user_idx
  on public.lab_exercises (user_id, language, difficulty);

-- القراءة العامة متاحة للمسجلين، والتمارين المولّدة لصاحبها فقط.
drop policy if exists "lab_exercises_read_authenticated" on public.lab_exercises;
create policy "lab_exercises_read_authenticated" on public.lab_exercises
  for select to authenticated
  using (user_id is null or user_id = auth.uid());

-- user_id مطلوب في تعبير RLS، لكن test_cases/hints يفضلان service-role فقط.
grant select (user_id) on public.lab_exercises to authenticated;
grant all on public.lab_exercises to service_role;

commit;
