-- db/131-magic-proactive.sql
-- 🔔 المرحلة 4 — الاستباقية: سجل رسايل Magic الاستباقية (idempotency + cooldown).
-- شغّل من Supabase SQL Editor — آمن للتشغيل المتكرر.
--
-- الجدول ده هو:
--   1) قيد التكرار: unique (user_id, kind, cairo_day) — الرسالة تبعت مرة واحدة في اليوم
--      لكل نوع حتى لو cron اشتغل مرتين أو الطالب فتح الموقع كذا مرة.
--   2) مصدر الـ cooldown: buildProactiveNudges بيقرا آخر يوم لكل نوع من هنا.

create table if not exists public.magic_proactive_log (
  id uuid primary key default gen_random_uuid (),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in (
    'exam_countdown', 'task_overdue', 'streak_rescue', 'absence_comeback', 'daily_plan'
  )),
  cairo_day date not null,
  title text not null,
  body text not null,
  href text,
  created_at timestamptz not null default now (),
  unique (user_id, kind, cairo_day)
);

create index if not exists magic_proactive_log_user_day_idx
  on public.magic_proactive_log (user_id, cairo_day desc);

alter table public.magic_proactive_log enable row level security;

drop policy if exists "magic proactive: owner reads" on public.magic_proactive_log;
drop policy if exists "magic proactive: owner deletes" on public.magic_proactive_log;
drop policy if exists "magic proactive: owner inserts" on public.magic_proactive_log;

-- الطالب يقرا رسايله ويقدر يقفلها (حذف = متبعتش تاني النهارده).
create policy "magic proactive: owner reads" on public.magic_proactive_log
  for select using (auth.uid () = user_id);
create policy "magic proactive: owner inserts" on public.magic_proactive_log
  for insert with check (auth.uid () = user_id);
create policy "magic proactive: owner deletes" on public.magic_proactive_log
  for delete using (auth.uid () = user_id);
-- مفيش update: الرسالة ثابتة — تتكتب مرة وتتقري.
