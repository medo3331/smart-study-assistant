-- ============================================================================
-- db/167 — اختبارات الصلاحيات بعد التطبيق (Staging / Production)
-- READ-ONLY: استعلامات فحص فقط، لا تغيّر أي شيء.
--
-- متى؟ بعد تطبيق 167-quota-rpc-ownership-hardening.sql مباشرة.
-- كيف؟ شغّل الاستعلامات أدناه وتحقق من النتائج المتوقعة.
--
-- الفحوص السلوكية (رفض anon، عزل الملكية، الحد اليومي، idempotency، ledger)
-- مثبتة على PostgreSQL حقيقي في:
--   scripts/db/test-quota-167-embedded.cjs   (29/29 — بيئة embedded محلية)
--   scripts/db/quota-167-live-bodies-snapshot.sql  (لقطة "قبل" — إثبات الثغرة)
-- هذا الملف يعيد الفحوص الكتالوجية نفسها على القاعدة الفعلية بعد التطبيق.
-- ============================================================================

-- ── 1) EXECUTE للدوال الأربع ──────────────────────────────────────────────
-- المتوقع لكل صف: public=false, anon=false
-- (public=false يغلق درس 167: CREATE OR REPLACE FUNCTION يمنح PUBLIC افتراضيًا)
SELECT p.proname AS function_name,
       has_function_privilege('public', p.oid, 'EXECUTE')      AS "public",
       has_function_privilege('anon', p.oid, 'EXECUTE')        AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
       has_function_privilege('service_role', p.oid, 'EXECUTE')  AS service_role
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('consume_service_quota','refund_service_quota',
                    'peek_service_quota','grant_monthly_credits')
ORDER BY p.proname;
-- المتوقع:
--   consume_service_quota  | f | f | t | t
--   refund_service_quota   | f | f | t | t
--   peek_service_quota     | f | f | t | t
--   grant_monthly_credits  | f | f | f | t   ← authenticated ممنوع

-- ── 2) صلاحيات جدول العدّادات ─────────────────────────────────────────────
SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name = 'ai_service_usage_daily'
ORDER BY grantee, privilege_type;
-- المتوقع:
--   anon: لا صفوف إطلاقًا
--   authenticated: SELECT فقط (لا INSERT/UPDATE/DELETE/TRUNCATE)
--   service_role: كامل الصلاحيات

-- ── 3) سياسات RLS على الجدول ──────────────────────────────────────────────
SELECT policyname, cmd, roles, qual
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'ai_service_usage_daily';
-- المتوقع: ai_service_usage_daily_owner_select فقط (SELECT، USING auth.uid() = user_id)
-- ويجب ألا تظهر ai_service_usage_daily_service_all

-- ── 4) RLS مفعّل أصلًا على الجدول ─────────────────────────────────────────
SELECT relname, relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND relname = 'ai_service_usage_daily';
-- المتوقع: rls_enabled = true

-- ── 5) فحص سلوكي سريع على القاعدة الفعلية (اختياري لكن موصى به) ──────────
-- نفّذه بعميل anon حقيقي (مثل مفتاح anon من Supabase) — يفشل بالرفض:
--   SELECT * FROM public.consume_service_quota(
--     '00000000-0000-0000-0000-000000000000'::uuid, 'image', 5);
-- المتوقع: خطأ صلاحية (42501 permission denied for function
-- consume_service_quota) — لا يُنفّذ الاستدعاء أصلًا.
-- وبعميل authenticated لمستخدم حقيقي: consume لحصته يعمل، ولمستخدم آخر ⇒ forbidden.
