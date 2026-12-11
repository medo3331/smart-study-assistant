-- ============================================================================
-- db/174 — Final Simulation Mode (محاكاة الامتحان النهائي بوقت حقيقي)
-- ============================================================================
-- البنية فوق db/173 بدون أي جدول جديد: جلسات التشخيص AI بتاخد عمودين
-- يفرقوا المحاكاة النهائية عن التشخيص العادي:
--   mode              'diagnostic' (قياس مستوى) | 'final_sim' (محاكاة نهائية)
--   duration_seconds  مدة المحاكاة بالثواني — null في التشخيص العادي.
--
-- الإنفورسمنت مقصود إنه لين (soft): submit بيرجّع time_exceeded بدون رفض —
-- طالب ليلة امتحان ماراح نرمي شغله بسبب ثواني. الرقم بيبقى صادق في النتيجة.
--
-- Idempotent; additive only.
-- ============================================================================

alter table public.ai_diagnostic_sessions
  add column if not exists mode text not null default 'diagnostic',
  add column if not exists duration_seconds int;

-- قيد القيم المسموحة — idempotent (نمسح القديم قبل الإضافة لو موجود باسم تاني).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ai_diag_sessions_mode_check'
      and conrelid = 'public.ai_diagnostic_sessions'::regclass
  ) then
    alter table public.ai_diagnostic_sessions
      add constraint ai_diag_sessions_mode_check
      check (mode in ('diagnostic', 'final_sim'));
  end if;
end $$;

-- فهرس خفيف لاستعلامات وضع ليلة الامتحان (آخر محاكاة لكل مادة).
create index if not exists ai_diag_sessions_user_mode_idx
  on public.ai_diagnostic_sessions (user_id, mode, created_at desc);

comment on column public.ai_diagnostic_sessions.mode is
  'diagnostic = قياس مستوى (افتراضي) | final_sim = محاكاة امتحان نهائي بوقت حقيقي.';
comment on column public.ai_diagnostic_sessions.duration_seconds is
  'مدة المحاكاة بالثواني (final_sim فقط). Enforcement لين: submit بيرجّع time_exceeded بدون رفض.';
