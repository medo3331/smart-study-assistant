-- 184 — نظافة الذاكرة: أسماء الملفات مش مواد
--
-- المشكلة الحية (من بيانات الإنتاج): عنوان المصدر المفتوح من مساحة العمل
--   («LEC3.pdf»، «lecture 4-1.pdf») اتخزن في ai_memories كـ recent_subject —
--   فيصير ماجيك «فاكر» أن مادة الطالب اسم ملف.
-- الإصلاح في الكود: rememberSessionContext بيرفض أي قيمة شكلها اسم ملف
--   (lib/magic/memory.ts → looksLikeFilename).
-- إصلاح البيانات الحية: حذف الصفوف الملوثة (جلسة — بتتبدل في كل محادثة
--   فالحذف آمن تمامًا).
--
-- إعادة التشغيل آمنة (idempotent).

BEGIN;

DELETE FROM public.ai_memories
WHERE kind IN ('recent_subject', 'recent_lesson')
  AND value ~* '\.(pdf|docx?|pptx?|xlsx?|csv|txt|md|json|png|jpe?g|mp3|mp4|m4a|wav|zip)\s*$';

COMMIT;
