# MAGICLY — P0 Closure Report

**التاريخ:** 5 ديسمبر 2026
**النطاق:** Task 1 (تنفيذ محلي) + Task 2 (مراجعة واختبارات) + Tasks 3–6 (خطط وتصاميم جاهزة).
**حدود:** صفر Production SQL، صفر Push/Merge/Deploy، صفر تعديل أرصدة، صفر Refund حقيقي.

---

## Executive Summary

أُصلح `checkGuestRateLimit` fail-open محليًا (Task 1) وأُضيف عقد اختبارات
Idempotency/Refund كامل (Task 2) مبنيًا على توقيعات الدوال الحية من pg_proc.
كشف التحقق الحي للـP0-5 ثغرتين حقيقيتين جديدتين: **anon يستطيع استنزاف/تصفير
حصص أي مستخدم** عبر `consume_service_quota` و`refund_service_quota`
(فحص المالك الداخلي يتخطى عندما `auth.uid() IS NULL`). أُعدت خطط Staging
والـReconciliation وربط الاستوديو بالـLedger كوثائق جاهزة للموافقة.

**النتائج:** 1459/1459 اختبارًا ناجحًا (lib/ai + lib/agent + app/api)،
`tsc --noEmit` = 0، ESLint = 0.

---

## Task 1 — Guest Rate Limit fail-closed (منفذ محليًا)

### الإصلاح

| الملف | التغيير |
|---|---|
| `lib/ai/rate-limit.ts` | متغير جديد في `GuestRateLimitResult`: `{ allowed: false, degraded: true, ... }` — فرعا error/catch في `checkGuestRateLimit` يعيدان degraded بدل `allowed: true`؛ `buildGuestRateLimitBody` ضُيّق لمتغير التجاوز فقط |
| `lib/ai/ai-credit-guard.ts` | degraded ⇒ **503** `RATE_LIMIT_UNAVAILABLE` (ليس 429) — المزود المدفوع لا يُستدعى |
| `app/api/unified-ai/route.ts` | نفس المعالجة (503) في بوابة الزائر |
| `app/api/ai/usage/route.ts` | العرض يضيف `degraded: true` بدل عرض used=0 كأرقام حقيقية |

**المبادئ المطبقة:** فشل البنية ≠ تجاوز الحد (503 vs 429)؛ used=0 عند العجز
ليس استهلاكًا ناجحًا؛ رسائل API متوافقة (نفس بنية ok/error/code).

### الاختبارات (7 — `guest-rate-limit-fail-closed.test.ts`)

DB success ⇒ allowed / DB exceeded ⇒ 429 مع retryAfter / DB error ⇒ degraded /
DB timeout ⇒ degraded / نداءان متزامنان بنفس الفشل ⇒ degraded للاثنين /
degraded عبر الـguard ⇒ 503 والمزود لا يُستدعى / التجاوز عبر الـguard يبقى 429
GUEST_RATE_LIMIT (لا خلط).

## Task 2 — Reservation Idempotency & Refund (مراجعة + 12 اختبارًا)

### نتائج المراجعة (توقيعات حية من pg_proc — قراءة فقط)

- `reserve_ai_credit(...)` → `{success, already_existed, balance}`: مرجع مكرر
  يُعالج **داخل الدالة** (already_existed=true بلا خصم تاني)؛ في سباق التزامن
  يعطي duplicate-key ⇒ `interpretReserveResult` يعامله ok/duplicate —
  **الفهرس الفريد يثبت الحجز الأصلي** (Duplicate لا يعني نجاحًا إلا بذلك).
- `refund_ai_credit(p_user_id, p_ref_id)` → `{refunded, already_refunded, balance}`:
  بلا حجز مقابل ⇒ refunded=false (**لا refund بلا حجز على مستوى القاعدة**)؛
  refund مكرر ⇒ already_refunded=true بلا صف ثانٍ في الـledger.
- فشل تحديث الميتاداتا بعد حجز ناجح ⇒ best-effort (لا يرمي، الحجز صحيح).

### الاختبارات (12 — `reserve-refund-idempotency.test.ts`)

مرجعان متطابقان ⇒ ok بالاثنين بنفس refId وrefund=0 / نداءان متزامنان ⇒ ok
/no-refund / duplicate-key race ⇒ ok/duplicate / فشل مرتين ⇒ 402 بالاثنين +
لا مزود ولا refund / فشل الحجز ⇒ الـguard لا يستدعي refund أصلًا / refund
مرة واحدة بنفس المرجع / refund مكرر ⇒ لا يرمي (DB يمنع) / refund بلا حجز ⇒
أثر صفري / timeout في refund ⇒ يُسجَّل ولا يرمي / timeout بعد نجاح المزود
(ميتاداتا) ⇒ الحجز يبقى ok والrefId يعود.

## Task 3 — Staging Concurrency Plan

`MAGICLY_STAGING_CONCURRENCY_PLAN.md` — سيناريوهات C1–C7 (أُضيف C7: فشل بنية
تحتية أثناء فحص الزائر) ببيانات اختبارية مخصصة (`stgc%` refs، مستخدمون برصيد
5/1/0)، نتائج متوقعة، Ledger assertions، وترتيب تنظيف آمن بعكس الاعتماديات.
**يتطلب موافقة منفصلة على استخدام Staging قبل أي تشغيل.**

## Task 4 — P0-5 Security Verification (تأكيد حي — قراءة فقط)

**الحالة الحية المؤكدة لجدول `ai_service_usage_daily`:**
- anon + authenticated يملكان **TRUNCATE, DELETE, INSERT, UPDATE, SELECT**.
- سياسة `ai_service_usage_daily_service_all`: ALL / qual=true / roles=public ⇒
  RLS مفتوح فعليًا.

**اكتشافان حقيقيان جديدان (P0-class — يحتاجان إصلاحًا مع migration P0-5):**

| # | الاكتشاف | الدليل الحي | التأثير |
|---|---|---|---|
| N1 | `consume_service_quota` (Security Definer) فحص مالكها `if auth.uid() is not null and auth.uid() != p_user_id ...` — **anon (uid=null) يتخطاه**، وEXECUTE ممنوح لـanon | `pg_proc.prosrc` + `has_function_privilege('anon', ...)=true` | زائر غير مسجل يستطيع **استنزاف الحصة اليومية لأي مستخدم** (DoS على الحصص) بتمرير p_user_id |
| N2 | `refund_service_quota` بنفس الثغرة | نفس الدليل | زائر يستطيع **تصفير عدّاد أي مستخدم** بنداءات متكررة ⇒ إبطال حدود الاستخدام |
| ✅ | `grant_monthly_credits` | `has_function_privilege('anon', ...)=false` | محجوب عن anon فعلًا (بند P0-5 محقق) |

**سكربت الإصلاح المقترح (داخل migration P0-5 — لا تنفيذ):**

```sql
-- في الدوال الثلاث: استبدال شرط المالك بإحكام يمنع anon وغير المالك
-- IF (auth.uid() IS NULL OR auth.uid() <> p_user_id)
--    AND coalesce((auth.jwt()->>'role'),'') <> 'service_role' THEN
--   RAISE EXCEPTION '<fn>: forbidden';
-- END IF;
-- و: REVOKE EXECUTE ON FUNCTION public.consume_service_quota(uuid, text, integer) FROM anon;
--    REVOKE EXECUTE ON FUNCTION public.refund_service_quota(uuid, text) FROM anon;
--    peek_service_quota: يبقى للقراءة لكن بشرط مالك/service_role.

-- جدول ai_service_usage_daily:
DROP POLICY IF EXISTS ai_service_usage_daily_service_all ON public.ai_service_usage_daily;
REVOKE ALL ON public.ai_service_usage_daily FROM anon, authenticated;
```

اختبارات الصلاحيات الخمسة (anon INSERT ⇒ denied، RPC لمستخدم آخر ⇒ forbidden،
service_role ⇒ ok، grant من authenticated ⇒ denied، idempotency) في
`MAGICLY_P0_ADDITIONAL_VERIFICATION.md` §3.3 — شرط الاعتماد: نجاحها على
Staging أولًا بموافقة منفصلة على بيئة الاختبار.

## Task 5 — Reconciliation Design

`MAGICLY_RECONCILIATION_DESIGN.md` — حالات القرار A (362 بدليل استهلاك ⇒
consumed بلا refund) / B (287 ⇒ استرجاع آلي مقسم B1 ≥30 يومًا (مراجعة بشرية)،
B2 48h–30d (آلي)، B3 <48h (مؤجل)) / C (خاملون >60 يومًا)، مصادر الأدلة
وقيودها (operation_id لا يطابق ref_id ⇒ الارتباط الزمني احتمالي)، آلية CSV
للمراجعة البشرية بموافقة منفصلة لكل فئة، ومنع التكرار (settle صريح + ربط
المعرّفات + reconciler دوري). **ممنوع تعديل أي سجل قبل الموافقات.**

## Task 6 — Image Studio Accounting Plan

`MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md` — تصميم ربط الاستوديو بالـLedger:
تسلسل الحجز قبل المزود بنفس نمط image-gen، أسعار من `CREDIT_COSTS` حصرًا
(قرار تجاري مطلوب لدفع المشتركين كريديت للصور)، idempotency key، ترحيل الحد
اليومي من Map إلى RPC (شرط مسبق: إصلاح N1/N2)، و7 حالات اختبار وتسلسل تنفيذ
بموافقات منفصلة.

---

## نتائج التحقق النهائية

| الفحص | النتيجة |
|---|---|
| vitest (lib/ai + lib/agent + app/api) | **1459/1459** (101 ملف) |
| الاختبارات الجديدة (Task 1 + Task 2) | 7 + 12 = **19/19** |
| `npx tsc --noEmit` | 0 أخطاء |
| `npx eslint` على الملفات المعدلة | 0 أخطاء |

## مخاطر متبقية (بانتظار موافقات)

1. **N1/N2 (جديد):** anon DoS/تصفير الحصص — لا يُغلق إلا بـmigration P0-5 على
   Staging ثم Production (موافقات منفصلة). لا يسمح باستخدام AI بلا خصم لكنه
   يسمح بتجاوز حدود الآخرين.
2. `checkAgentRateLimit` لديها نفس نمط fail-open القديم (`rate-limit.ts` ~368) —
   **خارج نطاق التفويض** ولم تُلمس؛ مؤجلة لقرارك (P1 مقترح).
3. `/api/ai/image` ما زال بلا محاسبة — الخطة جاهزة (Task 6)، التنفيذ موقوف.
4. الـ649 حجزًا كما هي — التصميم جاهز، التنفيذ موقوف.
5. `ai_service_usage_daily` ما زالت قابلة للكتابة من العملاء حتى تطبيق P0-5.

## ملفات لم تُمس

Commit `7bc6d1f4`، جميع تقارير التدقيق untracked، worktrees، `.scratch-dbq.cjs`،
أرصدة/اشتراكات أي مستخدم، أي بيانات Production.
