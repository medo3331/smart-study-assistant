-- ============================================================================
-- 156 — Resend-only: إزالة البصمة المعمارية لـBrevo من سكيما نظام البريد
-- ============================================================================
-- السياق: قرار معماري v2 — Resend هو المزود الوحيد حاليًا. الجدول
--         email_provider_health كان لوح حالة circuit breaker لمزود أساسي
--         (Brevo)؛ مع مزود وحيد لا breaker ولا حاجة له.
--
-- ملاحظة تاريخية: migration 153 (المطبقة على Magiclly-Staging) تظل كما هي
-- ولا تُعدَّل — هذا الملف يحمل التغيير اللاحق فوقها، idempotent بالكامل.
--
-- لا token/OTP/روابط في أي من هذا — جداول مجردة من المحتوى الحساس.
-- ============================================================================

-- ١) إسقاط جدول صحة المزودين (لم يعد مطلوبًا مع مزود واحد).
--    إعادة إنشائه مستقبلًا بسيطة إن أُضيف مزود ثانٍ ومنطق breaker.
drop table if exists public.email_provider_health;

-- ٢) تضييق قيد المزود في أحداث التسليم إلى resend فقط (الحالة الفعلية).
--    إضافة مزود ثانٍ مستقبلًا = إعادة إنشاء القيد بقيمة إضافية.
alter table public.email_delivery_events drop constraint if exists email_delivery_events_provider_check;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'email_delivery_events_provider_check'
      and conrelid = 'public.email_delivery_events'::regclass
  ) then
    alter table public.email_delivery_events
      add constraint email_delivery_events_provider_check
      check (provider in ('resend'));
  end if;
end $$;

comment on table public.email_delivery_events is
  'Send Email Hook delivery events (Resend-only provider). Unique per (hook_request_id, recipient) — one row per message, enabling Secure Email Change dual-send and per-message idempotency. State machine: processing -> accepted | permanent_failed | retryable_failed | unknown. Lease expiry allows crash recovery via CAS. No tokens, no OTPs, no confirmation URLs.';

-- ============================================================================
-- ROLLBACK:
--   create table public.email_provider_health ( ... ); -- كما في 153
--   alter table public.email_delivery_events drop constraint email_delivery_events_provider_check;
--   alter table public.email_delivery_events add constraint email_delivery_events_provider_check
--     check (provider in ('brevo','resend'));
-- ============================================================================
