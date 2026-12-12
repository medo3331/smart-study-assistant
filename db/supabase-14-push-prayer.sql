-- ===========================================================================
-- db/14 — Web Push لتذكيرات الصلاة والأذان
-- ---------------------------------------------------------------------------
-- 1) عمود settings على push_subscriptions: نسخة من إعدادات التنبيهات للمستخدم
--    (prayer_notifications / adhan_enabled / adhan_muted / reminder_minutes /
--    latitude / longitude / timezone / calculation_method / madhab).
--    السبب: إعدادات الإشعارات محلية (localStorage) — الـ cron السيرفري مش
--    بيقدر يقراها من profiles، فبنخزنها جنب الاشتراك نفسه وتتحدث من العميل.
-- 2) push_notification_log: سجل منع التكرار — مفتاح واحد لكل (مستخدم، صلاة،
--    نوع) في اليوم، عشان الإشعار يتبعت مرة واحدة سواء جاء من العميل (الموقع
--    مفتوح) أو من cron السيرفر (الموقع مقفول).
-- ===========================================================================

alter table public.push_subscriptions
  add column if not exists settings jsonb not null default '{}'::jsonb;

create table if not exists public.push_notification_log (
  user_id uuid not null,
  dedupe_key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, dedupe_key)
);

-- RLS بدون سياسات: القراءة والكتابة عبر service-role فقط (الـ cron والـ API
-- routes). العميل بيوصّل عبر /api/push/mark-sent بمفتاح خدمي من غير ما يشوف
-- الجدول مباشرة.
alter table public.push_notification_log enable row level security;

create index if not exists idx_push_notification_log_sent_at
  on public.push_notification_log (sent_at);
