-- ============================================================================
-- Lesson Studio — Bookmarks للأجزاء (أقسام الشرح + نقاط الفيديو)
-- migration additive واحدة على نفس الجدول lesson_content.
-- التاريخ: ٢٠٢٦-١١-١٦
--
-- شغّله في Supabase → SQL Editor بعد db/46 و db/47 و db/119 و db/120.
-- آمن للتكرار (add column if not exists).
--
-- اللي بيضيفه (عمود jsonb على نفس الجدول lesson_content — RLS الجدول
-- بيغطيه تلقائيًا، مفيش policies إضافية):
--   bookmarks — ماركرات الطالب على أجزاء الدرس:
--       { items: [{ id, kind: "section" | "video", sectionId, heading,
--                   videoT, createdAt }], updatedAt }
--     kind "video" = ماركر نقطة فيديو (عبر محاذاة القسم بالتفريغ — بدون enablejsapi).
-- ============================================================================

alter table public.lesson_content
  add column if not exists bookmarks jsonb;

comment on column public.lesson_content.bookmarks is
  'ماركرات الطالب على أجزاء الدرس: { items: [{ id, kind: "section"|"video", sectionId, heading, videoT, createdAt }], updatedAt } — إدارة كاملة من StudyNavigator.';
