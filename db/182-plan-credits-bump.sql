-- ============================================================================
-- 182 — رفع كريدت الباقات لمستوى نية صاحب المنتج (قرار تسعيري — 2026-12)
-- ============================================================================
-- 🔍 تدقيق الإنتاج: المنح الفعلي كان أقل بكتير من المقصود
--    (pro أسبوعي 100 بدل 250، ultra أسبوعي 250 بدل 500...).
-- ✅ القيم الجديدة (تم تطبيقها على الإنتاج — هذا الملف هو سجل المصدر):
--    basic: 60/أسبوع · 250/شهر   (كان 25/100)
--    pro:   250/أسبوع · 1000/شهر (كان 100/400)
--    ultra: 500/أسبوع · 2000/شهر (كان 250/1000)
-- الأسعار بدون تغيير. دالة المنح بتقرأ plan_prices أولًا ثم
-- subscription_plans.credits_monthly كـ fallback — الاتنين اتحدثوا.
-- idempotent: إعادة التشغيل آمنة (نفس القيم).
-- ============================================================================

update public.plan_prices set credits = 60   where plan_key = 'basic' and period = 'weekly';
update public.plan_prices set credits = 250  where plan_key = 'basic' and period = 'monthly';
update public.plan_prices set credits = 250  where plan_key = 'pro'   and period = 'weekly';
update public.plan_prices set credits = 1000 where plan_key = 'pro'   and period = 'monthly';
update public.plan_prices set credits = 500  where plan_key = 'ultra' and period = 'weekly';
update public.plan_prices set credits = 2000 where plan_key = 'ultra' and period = 'monthly';

-- التوافق: عمود الخطة (fallback دالة المنح + بعض الصفحات)
update public.subscription_plans set credits_monthly = 250  where plan_key = 'basic';
update public.subscription_plans set credits_monthly = 1000 where plan_key = 'pro';
update public.subscription_plans set credits_monthly = 2000 where plan_key = 'ultra';
