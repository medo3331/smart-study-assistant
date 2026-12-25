-- 157 — Unified onboarding: free-text university/faculty/major entry
-- الهدف: أي مستخدم يقدر يكتب اسم جامعته/كلية/تخصصه لو مش موجودين في الـtaxonomy.
-- الأعمدة nullable بالكامل — التراجع آمن ومفيش أي تأثير على البيانات الموجودة.
-- التوافق: طلبة المدارس والخريجين مش بيلمسوا الأعمدة دي خالص.
-- Idempotent: ADD COLUMN IF NOT EXISTS.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS custom_university TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS custom_faculty TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS custom_department TEXT;

COMMENT ON COLUMN public.profiles.custom_university IS 'اسم الجامعة المكتوب حرًا لما مش موجودة في universities taxonomy';
COMMENT ON COLUMN public.profiles.custom_faculty IS 'اسم الكلية المكتوب حرًا لما مش موجودة في university_faculties';
COMMENT ON COLUMN public.profiles.custom_department IS 'اسم القسم/التخصص المكتوب حرًا لما مش موجود في university_departments';
