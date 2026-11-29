-- ============================================================================
-- Lesson Studio — لغة الشرح الواعية بلغة المادة (مطلب «الشرح مش بس للعربي»)
-- التاريخ: ٢٠٢٦-١٢
--
-- شغّله في Supabase → SQL Editor. آمن للتكرار (add column if not exists).
--
-- اللي بيضيفه (عمود واحد additive على lesson_content — RLS الجدول بيغطيه
-- تلقائيًا، مفيش policies إضافية):
--   explanation_lang — اختيار لغة الشرح لكل درس:
--     NULL  = «نفس المادة» (auto) — السيرفر بيكتشف لغة المادة من التفريغ/الوصف
--     'ar'  = عربي صريح
--     'en'  = English صريح
--
-- ملاحظة ملكية: إعادة تسمية الدرس (display title) مش محتاجة migration —
-- `study_days` جدول per-user (فيه user_id وكل الاستعلامات بتتفلتر بيه)
-- فالتعديل بيحصل مباشرة على `topic` بسياسة الملكية الموجودة.
-- ============================================================================

alter table public.lesson_content
  add column if not exists explanation_lang text;

-- قيمة صالحة فقط: NULL / 'ar' / 'en' — أي قيمة تانية بتترفض على مستوى الداتابيز.
alter table public.lesson_content
  add constraint lesson_content_explanation_lang_check
  check (explanation_lang is null or explanation_lang in ('ar', 'en'));

comment on column public.lesson_content.explanation_lang is
  'اختيار لغة الشرح لكل درس: NULL = نفس المادة (كشف تلقائي من التفريغ/الوصف) | ar | en — قرار المولّدات في /api/lesson-content.';
