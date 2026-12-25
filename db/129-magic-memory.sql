-- db/129-magic-memory.sql
-- 🧠 المرحلة 3 — الذاكرة المتطورة: توسيع أنواع ذاكرة الطالب الدائمة.
-- شغّل من Supabase SQL Editor — آمن للتشغيل المتكرر.
--
-- قبل كده: الجدول `ai_memories` (db/ai-learning.sql) كان بيقبل 6 أنواع بس
-- (weak_topic / preferred_style / recent_subject / recent_lesson /
-- completed_topic / common_mistake) — وكلها من تحليل الجلسة.
-- دلوقتي المستخرج الموثوق (LLM) بيحفظ حقائق دائمة عن الطالب نفسه،
-- فمحتاجين أنواع بتوصف الطالب مش الجلسة.

-- 1) توسيع قائمة الأنواع المسموحة.
alter table public.ai_memories drop constraint if exists ai_memories_kind_check;
alter table public.ai_memories add constraint ai_memories_kind_check
  check (kind in (
    'weak_topic', 'preferred_style', 'recent_subject', 'recent_lesson',
    'completed_topic', 'common_mistake',
    -- أنواع الذاكرة الدائمة (المستخرج الموثوق):
    'goal',        -- هدف الطالب (امتحان، تفوق، جامعة...)
    'schedule',    -- مواعيد/جدول (امتحان يوم الخميس، بيذاكر بالليل...)
    'strength',    -- نقطة قوة (بيحب الأمثلة العملية، قوي في حساب...)
    'fact'         -- حقيقة دائمة عن الطالب (بيدرس ثانوية عامة، بيذاكر بيولوجي...)
  ));

-- 2) حد قيمة أطول شوية للحقائق الدائمة (كانت 300).
alter table public.ai_memories drop constraint if exists ai_memories_value_check;
alter table public.ai_memories add constraint ai_memories_value_check
  check (char_length(value) between 1 and 300);
