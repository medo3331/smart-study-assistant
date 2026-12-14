-- ============================================================================
-- مكتبة مساحة العمل — درس حقيقي لكل ملف/محاضرة (توحيد ستوديو الدرس)
-- التاريخ: ٢٠٢٦-١٢
--
-- شغّله في Supabase → SQL Editor. آمن للتكرار (add column if not exists).
--
-- الفكرة: ستوديو درس الخطة كله مخزّن في lesson_content ومرتبط بمفتاح أجنبي
-- بجدول study_days — فتوحيد «مساحة الدرس» للملفات والمحاضرات معناه إن كل
-- ملف/محاضرة يبقى له «درس ظل» حقيقي في نفس الجداول (داخل مكتبة مخفية:
-- study_configs بـ category = 'مكتبة مساحة العمل (داخلية)' — بتتفلتر من
-- قوائم الكورسات والداشبورد في الكود).
--
-- اللي بيضيفه:
--   materials.workspace_day_id — الدرس الظل المرتبط بالملف (null = لسه).
--   lectures.workspace_day_id  — الدرس الظل المرتبط بالمحاضرة (null = لسه).
--
-- ملاحظات:
--   • on delete set null: لو حذف الدرس، الملف يفضل موجود ويقدر يعمل درس جديد.
--   • فهرس فريد جزئي: ملف/محاضرة واحدة ⇐ درس ظل واحد.
--   • مفيش policies إضافية — RLS الجداول بيغطي الأعمدة الجديدة تلقائيًا.
--   • دروس المكتبة xp_reward = 0 (بدون XP — قرار المستخدم)، وبتتفتح دايمًا
--     عبر صف في study_day_unlocks (cost_paid = 0) عشان القفل التسلسلي.
-- ============================================================================

alter table public.materials
  add column if not exists workspace_day_id uuid
  references public.study_days (id) on delete set null;

alter table public.lectures
  add column if not exists workspace_day_id uuid
  references public.study_days (id) on delete set null;

create unique index if not exists materials_workspace_day_unique
  on public.materials (workspace_day_id)
  where workspace_day_id is not null;

create unique index if not exists lectures_workspace_day_unique
  on public.lectures (workspace_day_id)
  where workspace_day_id is not null;

comment on column public.materials.workspace_day_id is
  'درس الظل في study_days (مكتبة مساحة العمل المخفية) — مفتاح تجربة ستوديو الدرس الموحدة للملفات.';

comment on column public.lectures.workspace_day_id is
  'درس الظل في study_days (مكتبة مساحة العمل المخفية) — مفتاح تجربة ستوديو الدرس الموحدة للمحاضرات الصوتية.';
