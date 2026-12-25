-- ============================================================================
-- Lesson Studio — مادة الدرس المرفوعة (source_material) + حالة المراجعة المتباعدة (srs)
-- migration additive واحدة على نفس الجدول lesson_content.
-- التاريخ: ٢٠٢٦-١١-١٦
--
-- شغّله في Supabase → SQL Editor بعد db/46 و db/47 و db/119.
-- آمن للتكرار (add column if not exists).
--
-- اللي بيضيفه (أعمدة jsonb على نفس الجدول lesson_content — RLS الجدول
-- بيغطيها تلقائيًا، مفيش policies إضافية):
--   source_material — مادة الدرس المرفوعة من الطالب (PDF نصي/DOCX/PPTX/نص ملصوق):
--       { fileName, kind, units: [{ number, label, text }], text, pageCount,
--         unread: [أرقام الوحدات الفاضية], uploadedAt }
--     بتتحول لمقاطع verified citations — الشرح بيتبنى عليها كمصدر أساسي.
--   srs — حالة المراجعة المتباعدة (Leitner) لكروت الدرس:
--       { cards: { [frontKey]: { box, due, lastAt, lastResult } }, updatedAt }
-- ============================================================================

alter table public.lesson_content
  add column if not exists source_material jsonb,
  add column if not exists srs jsonb;

comment on column public.lesson_content.source_material is
  'مادة الدرس المرفوعة: { fileName, kind, units: [{ number, label, text }], text, pageCount, unread, uploadedAt } — المصدر الأساسي للشرح لما تكون موجودة (precedence على التفريغ المرتبط).';

comment on column public.lesson_content.srs is
  'حالة المراجعة المتباعدة (Leitner — ٥ صناديق): { cards: { [frontKey]: { box, due, lastAt, lastResult } }, updatedAt } — مفتاح الكارت = normalizeForMatch(front).';
