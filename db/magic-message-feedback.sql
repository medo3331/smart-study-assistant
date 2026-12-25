-- ============================================================================
-- 🔄 magic_message_feedback — حلقة تحسين البرومبت (تقييم الطالب لردود ماجيك).
-- شغّل هذا الملف مرة واحدة في Supabase SQL Editor (النسخة المرجعية في الريبو).
-- ============================================================================

create table if not exists public.magic_message_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  message_id uuid references public.chat_messages (id) on delete cascade,
  rating text not null check (rating in ('up', 'down')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);

alter table public.magic_message_feedback enable row level security;

drop policy if exists "magic_message_feedback: insert own" on public.magic_message_feedback;
create policy "magic_message_feedback: insert own"
  on public.magic_message_feedback for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "magic_message_feedback: select own" on public.magic_message_feedback;
create policy "magic_message_feedback: select own"
  on public.magic_message_feedback for select
  to authenticated
  using (auth.uid() = user_id);

-- قراءة سريعة لآخر تقييمات المستخدم (الـ directive في كل طلب شات بيبني منها)
create index if not exists magic_message_feedback_user_created_idx
  on public.magic_message_feedback (user_id, created_at desc);
