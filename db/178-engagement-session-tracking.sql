-- ============================================================================
-- db/178 — Session Tracking: تسجيل session_heartbeat في سجل الأحداث
-- ----------------------------------------------------------------------------
-- الغرض (Owner Phase 2 — Analytics Intelligence):
--   تتبع دخول الطلاب (DAU/WAU/MAU + أيام الغياب + الرجوع بعد غياب) عبر
--   نبضات حضور تُرسل من المتصفح كل بضع دقايق، وتُكتب عبر المسار الموثوق
--   record_engagement_event (db/59) — مفيش كتابة مباشرة من العميل.
--
-- ⚠️ trust_level = 'client_reported': إثبات ضعيف — تصريح المتصفح بالحضور.
--   صالح لتحليلات المالك فقط، وممنوع كإثبات مكافآت (قاعدة P1-C).
--
-- الحذف/التعطيل: UPDATE engagement_event_types SET is_active = false
--   WHERE event_type = 'session_heartbeat';
-- ============================================================================

BEGIN;

INSERT INTO public.engagement_event_types (
  event_type, source_table, trust_level, allowed_metadata_keys,
  max_metadata_bytes, max_events_per_hour, description, is_active
) VALUES (
  'session_heartbeat',
  'sessions',
  'client_reported',
  ARRAY['path']::text[],
  2048,
  30,
  'نبضة حضور من المتصفح (كل بضع دقايق والتبويب ظاهر) — لتحليلات الدخول DAU/WAU/MAU فقط، ليست إثبات مكافأة.',
  true
)
ON CONFLICT (event_type) DO UPDATE SET
  source_table = EXCLUDED.source_table,
  trust_level = EXCLUDED.trust_level,
  allowed_metadata_keys = EXCLUDED.allowed_metadata_keys,
  max_metadata_bytes = EXCLUDED.max_metadata_bytes,
  max_events_per_hour = EXCLUDED.max_events_per_hour,
  description = EXCLUDED.description,
  is_active = true;

COMMIT;

-- ----------------------------------------------------------------------------
-- فهارس استعلامات التحليلات (مسارات مسح زمني — تأمين للنمو، idempotent)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_engagement_events_occurred
  ON public.engagement_events (occurred_at);

CREATE INDEX IF NOT EXISTS idx_ai_usage_events_created
  ON public.ai_usage_events (created_at);

