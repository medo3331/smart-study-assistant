-- ============================================================================
-- 177-ai-study-plans.sql — خطط المذاكرة في استوديو ماجيكلي
--
-- جدول مستقل عن exam_plans (خطط الامتحان القريب) وplanner_goals (الأهداف
-- اليومية): الخطة هنا ناتجة من توليد AI في /ai-studio، ومحورها جدول أيام
-- ومهام منظم (plan_data jsonb) بيتصدّر PDF/Word كما هو.
--
-- ⚠️ شغّل الملف ده مرة واحدة في Supabase → SQL Editor.
--    تشغيله أكتر من مرة مش بيضرّ (كل حاجة if not exists / drop if exists).
-- ============================================================================

create table if not exists public.ai_study_plans (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,

  -- عنوان الخطة زي ما اتحفظ وقت التوليد (مثال: «خطة مذاكرة فيزياء أسبوعية»)
  title         text not null,

  -- weekly (مذاكرة أسبوعية) | exam_review (مراجعة قبل امتحان) | mastery (إتقان مادة)
  plan_type     text not null default 'weekly',

  subject       text,
  -- تاريخ الامتحان لخطة المراجعة — date مالوش ساعة زي exam_plans
  exam_date     date,
  -- الساعات المتاحة يوميًا زي ما المستخدم حددها
  daily_minutes integer,
  -- مستوى المستخدم في المادة (ضعيف/متوسط/جيد/متميز)
  level         text,
  notes         text,

  -- الخطة المنظمة نفسها: { overview, daily_schedule: [{ day, focus, tasks: [...] }], tips }
  plan_data     jsonb not null,

  is_archived   boolean not null default false,
  created_at    timestamptz not null default now()
);

create index if not exists ai_study_plans_user_created_idx
  on public.ai_study_plans (user_id, created_at desc);

alter table public.ai_study_plans enable row level security;

drop policy if exists "ai_study_plans: owner reads"   on public.ai_study_plans;
drop policy if exists "ai_study_plans: owner inserts" on public.ai_study_plans;
drop policy if exists "ai_study_plans: owner updates" on public.ai_study_plans;
drop policy if exists "ai_study_plans: owner deletes" on public.ai_study_plans;

create policy "ai_study_plans: owner reads"
  on public.ai_study_plans for select to authenticated
  using (user_id = auth.uid());

create policy "ai_study_plans: owner inserts"
  on public.ai_study_plans for insert to authenticated
  with check (user_id = auth.uid());

create policy "ai_study_plans: owner updates"
  on public.ai_study_plans for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "ai_study_plans: owner deletes"
  on public.ai_study_plans for delete to authenticated
  using (user_id = auth.uid());
