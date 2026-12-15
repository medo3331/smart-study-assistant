-- 183 — نصوص مميزات الباقات بالحدود الحقيقية (features truth)
--
-- المشكلة: subscription_plans.features كان فيه نصوص تسويقية كاذبة
--   («رسائل غير محدودة عمليًا» / «استخدام بلا حدود») بينما الحدود الفعلية
--   نافذة منزلقة 5 ساعات (db/181): free 100 · basic 150 · pro 200 · ultra 500
--   وكريدت المنحة (db/182): basic 60/250 · pro 250/1000 · ultra 500/2000.
-- الأعمدة المرجعية نفسها (messages_per_2h وغيرها) أعمدة CRUD قديمة غير مطبقة
-- وقت التشغيل — الصفحات بتعرض الأرقام الحقيقية من الكود وplan_prices دلوقتي.
--
-- إعادة التشغيل آمنة (تحديث نصوص ثابتة).
-- المصدر: db/181-chat-rolling-tier-limits.sql + db/182-plan-credits-bump.sql

BEGIN;

UPDATE public.subscription_plans SET features = to_jsonb(ARRAY[
  '100 رسالة ذكية كل 5 ساعات',
  '50 كريدت AI شهريًا',
  '5 رفع ملفات يوميًا · حتى 20MB',
  'الوصول لكل الوكلاء بحدود'
]::text[]) WHERE plan_key = 'free';

UPDATE public.subscription_plans SET features = to_jsonb(ARRAY[
  '150 رسالة ذكية كل 5 ساعات',
  '60 كريدت AI أسبوعيًا أو 250 شهريًا',
  '10 رفع ملفات يوميًا · حتى 50MB',
  'حدود أعلى للوكلاء (اختبارات، بحث، ملفات)'
]::text[]) WHERE plan_key = 'basic';

UPDATE public.subscription_plans SET features = to_jsonb(ARRAY[
  '200 رسالة ذكية كل 5 ساعات',
  '250 كريدت AI أسبوعيًا أو 1000 شهريًا',
  '30 رفع ملفات يوميًا · حتى 150MB',
  'حدود أعلى للوكلاء (اختبارات، بحث، ملفات، صور)',
  'أولوية في الدعم'
]::text[]) WHERE plan_key = 'pro';

UPDATE public.subscription_plans SET features = to_jsonb(ARRAY[
  '500 رسالة ذكية كل 5 ساعات',
  '500 كريدت AI أسبوعيًا أو 2000 شهريًا',
  '60 رفع ملفات يوميًا · حتى 1GB',
  'رفع فيديو وصوت',
  'أعلى أولوية في النماذج والوكلاء',
  'وصول مبكر للميزات الجديدة'
]::text[]) WHERE plan_key = 'ultra';

COMMIT;
