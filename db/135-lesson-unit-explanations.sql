-- ============================================================================
-- Lesson Studio — شرح الوحدات لوحدها (unit_explanations) — إصلاح 500/504
-- migration additive واحدة على نفس الجدول lesson_content.
-- التاريخ: ٢٠٢٦-١٢-٠١
--
-- شغّله في Supabase → SQL Editor بعد db/120 و db/134.
-- آمن للتكرار (add column if not exists).
--
-- اللي بيضيفه:
--   unit_explanations — شرح **كل وحدة** (صفحة/شريحة/فقرة) من مادة الدرس
--   المرفوعة، لكل وضع من الأوضاع الثلاثة، متولّد lazy عند الطلب (نداء صغير
--   لكل وحدة بدل نداء واحد ضخم على المادة كلها — ده اللي كان بيجيب الـ
--   500/504 على المواد الكبيرة):
--     { [unitNumber]: { [mode]: { kind, cited, text, summaryLine,
--                                 generatedAt, model } } }
--   stale لكل وحدة: generatedAt < source_material.uploadedAt ⇒ الوحدة دي
--   محتاجة إعادة شرح (زر «أعد الشرح» على مستوى الوحدة).
--
-- ملاحظة: RLS الجدول بيغطي الأعمدة الجديدة تلقائيًا — مفيش policies إضافية.
-- ============================================================================

alter table public.lesson_content
  add column if not exists unit_explanations jsonb;

comment on column public.lesson_content.unit_explanations is
  'شرح الوحدات لوحدها (lazy per-unit): { [unitNumber]: { [mode]: { kind: cited|text, cited, text, summaryLine, generatedAt, model } } } — nda2 صغير لكل وحدة بدل المادة كلها (إصلاح 500/504)؛ stale لكل وحدة بمقارنة generatedAt < source_material.uploadedAt.';
