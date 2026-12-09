-- ============================================================================
-- db/171-exam-prep-journey.sql — رحلة الاستعداد للامتحان (Phase 1)
-- Assessment Intelligence & Exam Preparation
-- ----------------------------------------------------------------------------
-- PROPOSED, NOT APPLIED. يُنفَّذ يدوياً من Supabase SQL Editor بعد مراجعة
-- بشرية، مع إصدار الكود. كل العبارات guarded (IF NOT EXISTS / DROP IF EXISTS)
-- ⇒ آمنة للتشغيل المتكرر.
--
-- الفكرة: **توسيع `exam_plans` لا استبداله.** خطة الطوارئ القائمة (الأيام
-- بـstudy_date وkind وis_done + RLS المالك + replan التشخيصي) تبقى كما هي
-- حرفياً؛ الرحلة تضيف عليها ٣ أعمدة فقط:
--
--   status        — دورة حياة الرحلة: proposed (بانتظار مراجعة الطالب)
--                   → active (اعتمدها الطالب) → archived (مؤرشفة).
--                   ⚠️ الصفوف القديمة تأخذ 'active' تلقائياً — كل الكود
--                   الحالي يستمر بالعمل بلا تغيير سلوك.
--   target_grade  — الدرجة التي يستهدفها الطالب (نص حر ≤ ٣٠ حرفاً).
--   journey       — بيانات الرحلة (مصادرها: lecture_ids/document_ids،
--                   طلب اختبار تشخيصي، مدخل الإنشاء) — jsonb مرن بلا
--                   أعمدة متناثرة، ويقرأه السيرفر فقط ولا يُثق به من العميل.
--
-- لماذا لا جدول exam_prep_journeys جديد؟
--   الرحلة **هي** خطة امتحان بمرحلة اعتماد إضافية. جدول موازٍ يعني نسخ
--   exam_plan_days أو join دائم بين الجدولين في كل استعلام عرض — مقابل
--   ثلاثة أعمدة additive بنمط db/02-plan-version-cols المجرَّب.
--
-- ROLLBACK (غير هادم):
--   alter table public.exam_plans drop constraint if exists exam_plans_status_check;
--   alter table public.exam_plans drop column if exists journey;
--   alter table public.exam_plans drop column if exists target_grade;
--   alter table public.exam_plans drop column if exists status;
--   (الكود القديم لا يقرأ هذه الأعمدة أصلاً.)
-- ============================================================================

alter table public.exam_plans add column if not exists status text not null default 'active';
alter table public.exam_plans add column if not exists target_grade text;
alter table public.exam_plans add column if not exists journey jsonb not null default '{}'::jsonb;

-- قيد الحالة: أي قيمة غير معروفة ترفض على مستوى القاعدة، لا في الكود فقط.
alter table public.exam_plans drop constraint if exists exam_plans_status_check;
alter table public.exam_plans
  add constraint exam_plans_status_check
  check (status in ('proposed', 'active', 'archived'));

-- استعلاما العرض (الكارت) والاستئناف (الرحلة) كلاهما يصفي بالحالة.
create index if not exists exam_plans_user_status_idx
  on public.exam_plans (user_id, status, exam_date);
