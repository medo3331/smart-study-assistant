-- ==========================================================================
-- 183 — مسار التعلّم (Learning Path) — الخطوة التوجيهية الأولى بعد التسجيل
-- ==========================================================================
-- الطالب بيختار مساره في أول خطوة من الـ onboarding:
--   notebook — نظام النوت بوك (مساحة العمل: رفع محاضرات + أدوات)
--   lessons  — نظام الدروس والخطة والمراحل (المركز التعليمي الموحد)
--   social   — التعلّم مع الأصدقاء وغرف المذاكرة (المجتمع)
-- null = «حددني بعدين» — الوصول يفضل زي الأول، مفيش قفل.
-- المسار مجرد «الصفحة اللي بتستقبلك» — قابل للتغيير من الإعدادات في أي وقت.
-- ==========================================================================

alter table public.profiles
  add column if not exists learning_path text;

-- قيمة واحدة من الثلاثة أو null — حماية من قيم شاذة.
alter table public.profiles
  drop constraint if exists profiles_learning_path_check;
alter table public.profiles
  add constraint profiles_learning_path_check
  check (learning_path is null or learning_path in ('notebook', 'lessons', 'social'));
