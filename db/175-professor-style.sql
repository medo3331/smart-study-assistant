-- ============================================================================
-- db/175 — Professor Style Engine (تحليل امتحانات الدكتور السابقة)
-- ============================================================================
-- الطالب يرفع/يلصق امتحان دكتوره، النظام يحلل نمطه (أنواع الأسئلة، الصياغة،
-- الصعوبة، المواضيع المتكررة) ويولّد تدريبات جديدة بنفس النمط من محاضرات
-- الطالب نفسه.
--
-- WHY SEPARATE TABLE: ملف امتحان الدكتور نص حر بتاع الطالب — مكانها مش
-- past_exams (بنك رسمي مُنتقى) ولا documents (أرشيف المواد). التحليل نفسه
-- JSON مُتحقَّق منه في lib/ai/professor-style.ts قبل الحفظ.
--
-- توليد التدريب بيعيد استخدام محرك التشخيص AI (db/173) بوضع جديد:
--   mode = 'professor_style' + profile_id يربط الجلسة بتحليل الدكتور.
-- التصحيح يفضل على نفس submit_ai_diagnostic_answers — مفيش RPC جديد.
--
-- Idempotent; additive only.
-- ============================================================================

-- ── ١) بروفايلات نمط الدكتور ────────────────────────────────────────────────
create table if not exists public.professor_exam_profiles (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  subject_name   text not null check (length(btrim(subject_name)) between 1 and 120),
  title          text not null default 'امتحان الدكتور'
                   check (length(btrim(title)) between 1 and 160),
  -- نص الامتحان كما أرسله الطالب — مرجع التحليل، محدود بطول معقول.
  source_text    text not null check (length(source_text) between 50 and 40000),
  -- ملخص النمط المُتحقَّق منه: {questionTypes[], difficultyLevel, phrasingNotes[],
  -- recurringTopics[], marksDistribution|null, notes|null}
  style_summary  jsonb not null,
  created_at     timestamptz not null default now()
);

create index if not exists prof_exam_profiles_user_idx
  on public.professor_exam_profiles (user_id, created_at desc);

alter table public.professor_exam_profiles enable row level security;

drop policy if exists "prof_profiles: user reads own" on public.professor_exam_profiles;
create policy "prof_profiles: user reads own"
  on public.professor_exam_profiles for select
  using (user_id = auth.uid());

drop policy if exists "prof_profiles: user creates own" on public.professor_exam_profiles;
create policy "prof_profiles: user creates own"
  on public.professor_exam_profiles for insert
  with check (user_id = auth.uid());

drop policy if exists "prof_profiles: user deletes own" on public.professor_exam_profiles;
create policy "prof_profiles: user deletes own"
  on public.professor_exam_profiles for delete
  using (user_id = auth.uid());

-- ── ٢) وضع جديد في جلسات التشخيص AI + ربط بالبروفايل ────────────────────────
alter table public.ai_diagnostic_sessions
  add column if not exists profile_id uuid
    references public.professor_exam_profiles (id) on delete set null;

-- توسيع قيد الـmode — drop + re-add idempotent.
alter table public.ai_diagnostic_sessions
  drop constraint if exists ai_diag_sessions_mode_check;
alter table public.ai_diagnostic_sessions
  add constraint ai_diag_sessions_mode_check
  check (mode in ('diagnostic', 'final_sim', 'professor_style'));

comment on table public.professor_exam_profiles is
  'Student-supplied professor exam text + AI-analyzed style summary (validated in lib/ai/professor-style.ts before insert). Not part of the official past_exams bank.';
comment on column public.ai_diagnostic_sessions.profile_id is
  'لوضع professor_style: تحليل نمط الدكتور اللي التدريب اتولّد على أساسه.';
