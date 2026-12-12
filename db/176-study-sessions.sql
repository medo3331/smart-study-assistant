-- ============================================================================
-- db/176 — Study Sessions — إدارة جلسة المذاكرة (Phase 2: Study Execution)
-- ----------------------------------------------------------------------------
-- جوهر «يوم مذاكرتي»: الطالب يبدأ مهمة، المؤقت يعدّ، ولو خرج ورجع يكمل.
--
-- مبدأ الحقيقة الوحيد: **الوقت الفعلي محسوب سيرفرًا** من فروق التواريخ بين
-- نبضات (heartbeats) — الكلاينت مايبعتش ثواني أبدًا. كل نبضة بتضيف
-- (now - last_active_at) بسقف يمنع تضخيم الوقت من تاب منسي مفتوح.
--
-- استئناف: جلسة نشطة واحدة لكل (طالب، يوم) — index جزئي يفرضها على مستوى
-- القاعدة. الرجوع للصفحة بيرجع للجلسة النشطة ويكمل منها.
--
-- إتمام اليوم الدراسي نفسه لسه زيه زي ما هو: نجاح كويز المحاضرة (≥60%)
-- هو اللي بيقفل اليوم في exam_plan_days — جلسة المذاكرة بتسجل **الوقت
-- والنشاط**، مش بتعمل إتمام وهمي.
--
-- ROLLBACK (كل الخطوات مستقلة وغير هادمة):
--   drop table if exists public.study_day_sessions;
-- ============================================================================

create table if not exists public.study_day_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  plan_id       uuid not null references public.exam_plans(id) on delete cascade,
  day_id        uuid not null references public.exam_plan_days(id) on delete cascade,
  -- active: شغالة (أو متوقفة مؤقتًا — الاستئناف منها) · completed: الطالب
  -- قفل الجلسة بنفسه · abandoned: اتسبت لجلسة تانية (جلسة واحدة نشطة للطالب).
  status        text not null default 'active'
                check (status in ('active', 'completed', 'abandoned')),
  started_at    timestamptz not null default now(),
  -- آخر نبضة — قاعدة حساب الوقت الفعلي في السيرفر.
  last_active_at timestamptz not null default now(),
  -- الوقت الفعلي بالثواني — سيرفر فقط (check يمنع السالب).
  active_seconds integer not null default 0 check (active_seconds >= 0),
  completed_at  timestamptz,
  created_at    timestamptz not null default now()
);

comment on table public.study_day_sessions is
  'Phase 2 — My Study Day: one active session per (user, day). Active time is
  server-computed from heartbeat deltas (capped), never client-supplied. Day
  completion stays quiz-driven (completeExamDayByLecture) — sessions record
  time and activity, never fake completion.';

-- جلسة نشطة واحدة لكل (طالب، يوم) — الاستئناف بيأمنها على مستوى القاعدة.
create unique index if not exists study_day_sessions_one_active_per_day
  on public.study_day_sessions (user_id, day_id)
  where status = 'active';

-- جلب جلسات اليوم للملخص.
create index if not exists idx_study_day_sessions_user_started
  on public.study_day_sessions (user_id, started_at desc);

-- ---------------------------------------------------------------------------
-- RLS — الطالب يقرأ ويكتب جلساته هو فقط. مفيش مشاركة بين الطلاب،
-- ومفيش أي مسار كتابة لغير المالك (الـAPI بيقرأ user من الجلسة أصلاً).
-- ---------------------------------------------------------------------------
alter table public.study_day_sessions enable row level security;

drop policy if exists "study_day_sessions: owner reads" on public.study_day_sessions;
create policy "study_day_sessions: owner reads"
  on public.study_day_sessions for select
  using (auth.uid() = user_id);

drop policy if exists "study_day_sessions: owner inserts" on public.study_day_sessions;
create policy "study_day_sessions: owner inserts"
  on public.study_day_sessions for insert
  with check (auth.uid() = user_id);

drop policy if exists "study_day_sessions: owner updates" on public.study_day_sessions;
create policy "study_day_sessions: owner updates"
  on public.study_day_sessions for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- مفيش delete من الـauthenticated — الجلسات سجل، مش منطقة حذف.
