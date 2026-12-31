-- =====================================================================
-- MAGICLY — Community C42: دعم فيديوهات الشات (تسجيل شاشة الموبايل)
-- =====================================================================

alter table public.study_room_messages drop constraint if exists study_room_messages_media_kind_check;
alter table public.study_room_messages add constraint study_room_messages_media_kind_check check (
  media_kind is null or media_kind in ('image','audio','file','video')
);
