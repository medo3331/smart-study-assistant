-- ============================================================================
-- Lesson Studio — رحلة الدرس: إنهاء الدرس (completion) — محطة 3
-- migration additive واحدة على نفس الجدول lesson_content.
-- التاريخ: ٢٠٢٦-١٢
--
-- ⚠️ الرقم: 136 متاخد بـ db/136-magic-style.sql — رقم الملف اتحرّك لـ 137
--    بنفس السابقة الموثَّقة لـ db/119 (اتحرّك من 48).
--
-- شغّله في Supabase → SQL Editor بعد db/135. آمن للتكرار
-- (add column if not exists). ⚠️ محتاج تشغيل يدوي — مش بيتشغّل تلقائيًا.
--
-- اللي بيضيفه (عمود واحد — RLS الجدول بيغطيه تلقائيًا، مفيش policies إضافية):
--   completion — تسجيل إكمال الدرس مرة واحدة (منع التكرار على مستوى الـ
--   action: لو الصف فيه completion صالحة بترجع cached بدون كتابة):
--     { kind: "quiz" | "plain", completedAt, quizAttemptId?, score? }
--   • kind=quiz    — نجاح كويز الدرس (الكوينز نفسها من مسار الكويز المحمي
--                    بالفهرس الفريد + السقف اليومي — مفيش كوينز إضافية هنا).
--   • kind=plain   — «إنهاء بدون جوائز» — تسجيل فقط بدون XP/كوينز.
--   • ممنوع عمود جديد لاختيار مصدر الشرح (بوابة المصدر بيتحفظ ضمنيًا:
--     source_material موجود = مسار المادة/المحاضرة، شرح متولد بدون مادة = AI).
-- ============================================================================

alter table public.lesson_content
  add column if not exists completion jsonb;

comment on column public.lesson_content.completion is
  'إكمال الدرس (رحلة الدرس): { kind: quiz|plain, completedAt, quizAttemptId?, score? } — بيتسجل مرة واحدة عبر action: complete_lesson في /api/lesson-content؛ لو موجود بيرجع cached. بدون كوينز إضافية للإكمال.';
