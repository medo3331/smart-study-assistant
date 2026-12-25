-- ===========================================================================
-- MAGICLY — C27 — تحدي اليوم بالـ AI
-- ---------------------------------------------------------------------------
-- daily_ai_challenges: سؤال واحد لكل يوم (يتولد كسولًا بأول طلب في اليوم).
-- daily_ai_challenge_attempts: محاولة واحدة لكل (مستخدم، يوم) — 3 محاولات،
-- الإجابة الصحيحة +30 XP بتُمنح من الكود عبر award_xp (سيرفر-أوثوريتاتيف).
-- ===========================================================================

create table if not exists public.daily_ai_challenges (
  id uuid primary key default gen_random_uuid(),
  day date unique not null,
  subject text not null,
  question text not null,
  answers text not null,            -- مفصولة بـ | — التطبيع يتم في الكود
  hint text,
  source text not null default 'ai' -- ai | fallback
);

alter table public.daily_ai_challenges enable row level security;

-- قراءة للكل المسجل — الكتابة من service بس (بدون policies)
grant select on public.daily_ai_challenges to authenticated;

create table if not exists public.daily_ai_challenge_attempts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  solved boolean not null default false,
  attempts int not null default 0,
  solved_at timestamptz,
  primary key (user_id, day)
);

alter table public.daily_ai_challenge_attempts enable row level security;

create policy "attempts_select_own" on public.daily_ai_challenge_attempts
  for select using (user_id = auth.uid());
create policy "attempts_insert_own" on public.daily_ai_challenge_attempts
  for insert with check (user_id = auth.uid());
create policy "attempts_update_own" on public.daily_ai_challenge_attempts
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update on public.daily_ai_challenge_attempts to authenticated;
