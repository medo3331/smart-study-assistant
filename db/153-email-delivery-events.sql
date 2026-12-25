-- ============================================================================
-- 153 — Send Email Hook: أحداث التسليم + صحة المزودين (idempotent — يدوي)
-- ============================================================================
-- الغرض: تسجيل كل نداء من Supabase Auth Send Email Hook مع idempotency
--        بـ hook_request_id (Standard Webhooks)، وحالة circuit breaker
--        لمزود Brevo الأساسي.
--
-- الخصوصية: يُخزَّن العنوان الكامل في عمود recipient (ضروري لقيد التفرّد
--            unique(hook_request_id, recipient) ولـ Secure Email Change) —
--            الجدول RLS deny-all + revoke من anon/authenticated (service-role فقط).
--            OTP/token/token_hash/روابط التأكيد لا تُخزَّن أبدًا.
--
-- ضمانات: idempotency يمنع ازدواج إعادة محاولات Supabase نفسها فقط.
--         لا ضمان exactly-once عبر مزودي البريد الخارجيين (at-least-once).
-- ============================================================================

create table if not exists public.email_delivery_events (
  id uuid primary key default gen_random_uuid(),
  -- مُعرّف النداء من هيدر webhook-id القياسي — أساس منع التكرار.
  -- الصف لكل رسالة (وليس لكل نداء) عشان Secure Email Change (رسالتان لعنوانين)
  -- وتُعاد المحاولة للرسائل الفاشلة فقط دون تكرار المقبولة.
  hook_request_id text not null,
  email_action_type text not null
    check (email_action_type in ('signup','invite','magiclink','recovery','email_change','email',
                                 'reauthentication','password_changed_notification','email_changed_notification',
                                 'phone_changed_notification','identity_linked_notification','identity_unlinked_notification',
                                 'mfa_factor_enrolled_notification','mfa_factor_unenrolled_notification')),
  -- آلة حالات: processing → accepted | permanent_failed | retryable_failed | unknown
  outcome text not null default 'processing'
    check (outcome in ('processing','accepted','permanent_failed','retryable_failed','unknown')),
  -- Lease ضد التعليق بعد crash: صف processing انتهت مهلته يُستعاد عبر CAS.
  lease_expires_at timestamptz not null default now() + interval '10 seconds',
  attempt_count int not null default 1,
  provider text check (provider in ('brevo','resend')),
  http_status int,
  provider_message_id text,
  -- نطاق البريد فقط (تقليل PII في التقارير).
  recipient_domain text,
  -- العنوان الكامل — مطلوب لقيد التفرّد والاستحواذ CAS (الجدول مغلق بالكامل عن العملاء).
  recipient text,
  user_id uuid,
  error_code text,
  latency_ms int,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (hook_request_id, recipient)
);

create index if not exists idx_email_delivery_events_action_time
  on public.email_delivery_events (email_action_type, created_at desc);
create index if not exists idx_email_delivery_events_outcome_time
  on public.email_delivery_events (outcome, created_at desc);
create index if not exists idx_email_delivery_events_lease
  on public.email_delivery_events (outcome, lease_expires_at);

create table if not exists public.email_provider_health (
  provider text primary key check (provider in ('brevo','resend')),
  state text not null default 'closed' check (state in ('closed','open','half_open')),
  cooldown_until timestamptz,
  consecutive_failures int not null default 0,
  updated_at timestamptz not null default now()
);

-- RLS: كلا الجدولين service-role فقط — لا وصول لأي عميل (نفس نمط email_deliveries).
alter table public.email_delivery_events enable row level security;
alter table public.email_provider_health enable row level security;

drop policy if exists "email_delivery_events no client" on public.email_delivery_events;
create policy "email_delivery_events no client" on public.email_delivery_events
  for select using (false);

drop policy if exists "email_provider_health no client" on public.email_provider_health;
create policy "email_provider_health no client" on public.email_provider_health
  for select using (false);

revoke all on public.email_delivery_events from anon, authenticated;
revoke all on public.email_provider_health from anon, authenticated;

comment on table public.email_delivery_events is
  'Send Email Hook delivery events. Unique per (hook_request_id, recipient) — one row per message, enabling Secure Email Change dual-send and per-message idempotency. State machine: processing -> accepted | permanent_failed | retryable_failed | unknown. Lease expiry allows crash recovery via CAS. No tokens, no OTPs, no confirmation URLs.';
comment on table public.email_provider_health is
  'Circuit breaker state per provider. Written by the send-email Edge Function (service role).';

-- ============================================================================
-- ROLLBACK:
-- drop table if exists public.email_provider_health;
-- drop table if exists public.email_delivery_events;
-- ============================================================================
