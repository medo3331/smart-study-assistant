-- ============================================================================
-- db/172-lesson-whiteboard.sql — الدرس المرئي على السبورة (Visual Whiteboard)
-- التاريخ: 2026-12-26
--
-- شغّله في Supabase → SQL Editor بعد db/171-exam-prep-journey.sql.
-- آمن للتكرار (if not exists).
--
-- عمود واحد في lesson_content (نفس فلسفة الشرح والـ labs — مصدر الحقيقة
-- لكل درس صف واحد لكل طالب): الدرس المرئي كامل JSON
-- (lib/lesson/whiteboard/types.ts — WhiteboardLesson):
--   { version, topic, lang, chapters: [{ title, segments: [{ narration, draws }] }] }
-- التوليد مرة واحدة عبر /api/lesson/whiteboard، والتشغيل محلي في المتصفح.
-- العمود يكتب من الراوت فقط (service role عبر الكلاينت المصادَع) —
-- RLS الجدول موجود مسبقًا ولا يحتاج أي policy جديدة.
-- ============================================================================

alter table public.lesson_content
  add column if not exists whiteboard jsonb;
