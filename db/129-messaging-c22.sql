-- ===========================================================================
-- MAGICLY — C22 — تطويرات الرسايل: منشن + رسائل مجدولة + معرض ميديا
-- ---------------------------------------------------------------------------
-- 1) messages.mentions      uuid[] — أعضاء الجروب المنشَن عليهم في الرسالة
-- 2) messages.scheduled_at  timestamptz — NULL = رسالة عادية مباشرة؛
--    بتاريخ مستقبلي = رسالة مجدولة (مخفية عن الجميع لحد موعدها، وساعتها
--    يتم "تفريغها" (scheduled_at = NULL) عبر flush في قراءة المحادثات
--    وده بيشغّل إشعارات + Web Push + Realtime UPDATE.
-- 3) فهارس: الرسائل المجدولة المستحقة + معرض الميديا.
-- Idempotent.
-- ===========================================================================

alter table public.messages
  add column if not exists mentions uuid[],
  add column if not exists scheduled_at timestamptz;

-- فهرس الرسائل المجدولة المستحقة (partial — صغير وسريع)
create index if not exists idx_messages_scheduled_due
  on public.messages (scheduled_at)
  where scheduled_at is not null;

-- فهرس معرض الميديا (صور/صوت/ملفات لكل محادثة)
create index if not exists idx_messages_media_gallery
  on public.messages (conversation_id, created_at desc)
  where is_deleted = false
    and message_type in ('image', 'audio', 'file');
