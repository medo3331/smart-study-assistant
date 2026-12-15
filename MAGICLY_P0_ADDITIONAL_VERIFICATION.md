# MAGICLY — P0 Additional Verification (Read-Only)

**التاريخ:** 5 ديسمبر 2026
**النطاق:** فحص `/api/ai/image` + جرد كل مستدعي مزودي الصور + خطة تزامن Staging
+ SQL واختبارات صلاحيات P0-5 (مُعدّة دون تطبيق) + خطة Reconciliation بالأرقام الحية.
**صفر تعديلات كود، صفر SQL تغييري، صفر Push/Deploy.**

---

## 1. فحص `/api/ai/image` (خدمة الاستوديو) بالكامل

**الملف:** `app/api/ai/image/route.ts` (122 سطرًا — فُحص كاملًا)

### الحمايات الموجودة (بالترتيب)

1. `requireUser` (`lib/api-guard.ts:24`) — 401 لغير المسجلين.
2. `resolveServiceTier` (`lib/ai/service-registry.ts:143`) — free ⇒ **403 PREMIUM_REQUIRED**.
   المستخدم المجهول (anonymous) لا يملك entitlements ⇒ يُصنَّف free ⇒ ممنوع. ✅
3. `checkRateLimit('image:{userId}', 3, 60s)` — **Redis (Upstash) مركزي** مع
   fallback في الذاكرة (`api-guard.ts:133-164`). ✅
4. `consumeServiceQuota` — حد يومي حسب الباقة (`service-registry.ts:198`).

### الاكتشافات

| # | الاكتشاف | الحكم |
|---|---|---|
| S1 | الاستوديو **لا يحجز كريديت إطلاقًا** — نظام حصة منفصل عن `reserve_ai_credit` | تصميم موازٍ مقصود، لكنه خارج نظام المحاسبة الموحد |
| S2 | `consumeServiceQuota` عدّاده **`Map` في الذاكرة** (`service-registry.ts:164`) مع إخلاء مفاتيح بعد 5000 | **NOT ENFORCED فعليًا على Vercel** — نفس الفئة الموثقة في `api-guard.ts:44-49`؛ الحد الفعلي = الحد × عدد الـinstances |
| S3 | التكلفة تُعاد للعميل في `cost: result.cost` لكن لا تُخصم من أي ledger | استخدام Pro/Ultra المدفوع غير مُحاسب في `ai_credit_ledger` |
| S4 | التجربة المفتوحة **لا تؤثر** على الاستوديو: `isAiOpenTrialActive` مستخدم فقط في `quota-check.ts`، و`resolveServiceTier` يقرأ entitlements فقط | المجهول والـfree محجوبان حتى أثناء التجربة ✅ |
| S5 | `pollinations` مزود مجاني ضمن قوائم كل الباقات (شبكة أمان) | يقلل التكلفة لكنه جزء من نفس المسار غير المحاسب |

**الخطورة:** P1 — التعرض محصور بمشتركي Pro/Ultra (بوابة الباقة تعمل)، والـ
rate-limit الأسبوعي Redis مركزي (3/دقيقة ⇒ سقف نظري ~4320 صورة/يوم/مستخدم
لو اشتغلت على مدار الساعة). ليست ثغرة وصول مفتوحة، لكنها مسار مدفوع بلا
محاسبة موحدة ولا حد يومي حقيقي.

**التوصية (لا تنفيذ الآن):** إما ربط الاستوديو بـ `guardAiAccessAndReserve`
بسعر موحد، أو ترحيل عدّاده إلى Redis/DB — قرار P1 يتطلب موافقة منفصلة.

### جرد كامل لمستدعي مزودي الصور

| المسار | الحماية | الحالة |
|---|---|---|
| `app/api/ai/image/route.ts` (استوديو) | tier 403 + Redis RL + حصة Weak | S1–S5 أعلاه |
| `app/api/ai/image-gen/route.ts` | guard + isAnonymous | ✅ مُصلح |
| `app/api/ai/route.ts` فرع الوسائط | guard قبل المزود + refund | ✅ مُصلح |
| `lib/agent/action-runner.ts` runImage | guard أو منع كلي بلا credits | ✅ مُصلح |
| `app/api/unified-ai/route.ts` (صور) | guard + isAnonymous | ✅ مُصلح |
| `app/api/ai/image-analysis/route.ts` | guard (`gemini-3.1-flash-image`, isVisionOrFile) | ✅ يستخدم الـguard |

جميع المسارات الأخرى المدفوعة (chat/diagram/file/plan/slides/lectures/lab/
curriculum/exam-plan/worship/web-research…) تمر بـ`guardAiAccessAndReserve`
— جُردت جميع مواقع الاستدعاء (36 موقعًا) وتستفيد تلقائيًا من إصلاح P0-1.

---

## 2. خطة اختبار التزامن الحقيقي على Staging

**الهدف:** إثبات أن الحجز ذري تحت ضغط فعلي (Mock لا يثبت ذلك).

### البيئة المطلوبة
- Staging بـ DATABASE_URL منفصل + مستخدمان اختباريان (A برصيد 5، B برصيد 1).
- تشغيل من سكربت Node خارج Next.js (مباشرة على Supabase service-role للإعداد فقط).

### السيناريوهات

| # | السيناريو | الإعداد | التوقع | التحقق |
|---|---|---|---|---|
| C1 | 10 طلبات متزامنة برصيد 5 | حجز تكلفة 1 لكل طلب | 5 تنجح، 5 ترجع 402، الرصيد النهائي = 0 | مجموع دلتا ledger = الرصيد الابتدائي − عدد الناجح |
| C2 | طلبان متزامنان بنفس idempotency ref | ref موحد | حجز واحد فقط (`already_existed` للثاني) | صف ledger واحد بالـref |
| C3 | نجاح مزود + فشل DB update | فصل قاعدة مؤقت / خطأ شبكة | لا خصم مزدوج ولا رصيد سالب | `min(balance) >= 0` في كل اللقطات |
| C4 | فشل مزود تحت تزامن | mock 503 لـ3 من 10 | 3 refunds بالضبط، لا refund مكرر | 3 صفوف `ai_refund` بالـref نفسه؟ لا — كل ref يظهر مرة |
| C5 | تجاوز Daily Limit بالتزامن | حد 5، إرسال 20 فوريًا | ≤ 5 عمليات مدفوعة تتجاوز البوابة | `ai_service_usage_daily` للـuser = 5 |
| C6 | الزائر المتزامن | 20 طلب anonymous فوريًا | ≤ 5 داخل نافذة 24h | عدّاد ledger للزائر |

### طريقة التنفيذ
```bash
# سكربت staging: scripts/staging-concurrency-test.mjs (يُكتب عند الموافقة)
# Promise.all لأزمنة بدء متطابقة، ثم مقارنة لقطات الرصيد قبل/بعد
```

**معيار النجاح:** `Displayed Balance = Initial − Σ(نجاح)` و لا صف ledger
يتعدي −رصيد المستخدم، ولا refund بلا حجز مقابله.

---

## 3. P0-5 — SQL واختبارات الصلاحيات (مُعدّة — **لم تُطبق**)

### 3.1 الاستعلامات التشخيصية للقراءة (تُنفذ على Staging أولًا)

```sql
-- السياسات والgrants الحالية
SELECT * FROM pg_policies WHERE tablename = 'ai_service_usage_daily';
SELECT grantee, privilege_type FROM information_schema.role_table_grants
 WHERE table_name = 'ai_service_usage_daily';
-- الدوال المعنية وتوقيعاتها الفعلية (للتحقق قبل REVOKE بالتوقيع)
SELECT p.proname, pg_get_function_identity_arguments(p.oid) args
 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname='public' AND p.proname IN
 ('consume_daily_usage','record_ai_usage_daily','grant_monthly_credits');
```

### 3.2 سكربت الإصلاح المقترح (migration جديدة — عند الموافقة فقط)

```sql
BEGIN;
DROP POLICY IF EXISTS ai_service_usage_daily_service_all ON public.ai_service_usage_daily;
REVOKE ALL ON public.ai_service_usage_daily FROM anon, authenticated;

-- تحصين شرط المالك في 5 RPCs (بالتوقيعات الفعلية من 3.1):
-- IF coalesce((auth.jwt()->>'role'),'') <> 'service_role'
--    AND (auth.uid() IS NULL OR auth.uid() <> p_user_id) THEN
--   RAISE EXCEPTION 'FORBIDDEN'; END IF;

REVOKE EXECUTE ON FUNCTION public.grant_monthly_credits(<args>)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.grant_monthly_credits(<args>) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grant_monthly_credits(<args>) TO service_role;
COMMIT;
```

### 3.3 اختبارات الصلاحيات (تُنفذ بعد التطبيق على Staging)

```sql
-- 1) العميل لا يستطيع الكتابة مباشرة (تُنفذ بـ anon key)
--    INSERT INTO ai_service_usage_daily ... ⇒ permission denied
-- 2) المستخدم لا يستطيع استدعاء RPC لمستخدم آخر (توقّع exception)
SELECT consume_daily_usage('<user-B-uuid>', 'chat');  -- بصلاحية user-A ⇒ FORBIDDEN
-- 3) service_role تستطيع (تُنفذ بمفتاح service_role) ⇒ نجاح
-- 4) grant_monthly_credits من authenticated ⇒ permission denied
-- 5) grant_monthly_credits من service_role ⇒ نجاح مرة واحدة (idempotency)
```

**شرط الاعتماد:** نجاح 1–4 و5 على Staging قبل أي تطبيق على Production.

---

## 4. خطة Reconciliation للـ649 حجزًا (أرقام حية — قراءة فقط)

### الحالة الحية (مقاسة 2026-12-05)

| المقياس | القيمة |
|---|---|
| حجوزات بلا refund مقابل | **649** |
| مستخدمون معنيون | 22 |
| كريديت معلقة | 651 |
| أقدم حجز | 2026-09-01 (~3 أشهر) |
| أحدث حجز | اليوم نفسه ⇒ المشكلة مستمرة الآن |

**توزيع الأعمار:** 41 حجزًا < يومين، 21 يومين–4 أيام، 34 بأيام،
133+120 (أيام 4–6)، 87+47+84+55 (أسبوع–أسبوعان+)… القسم الأكبر عمره ≥ 4 أيام.

**أسباب الـledger الموجودة:** `ai_reserve / owner_usage / monthly_grant /
admin_grant / ai_refund / expire / exchange` — **لا يوجد حدث تسوية (settle)** ⇒
الخصم النهائي لا يترك أثرًا، والحجز يبقى مفتوحًا للأبد ما لم يُسترجع.

**فحص الربط:** `ai_usage_events.operation_id` **لا يطابق** `ledger.ref_id`
حتى مع بادئة `ai_req:` (0 تطابق من 1593 حدثًا) ⇒ الربط المباشر مستحيل بالبيانات الحالية.

**الربط الزمني (نفس المستخدم، [الحجز −10 ثوانٍ، +60 ثانية]):**
- **362/649** لها حدث استخدام ⇒ استهلاك مشروع محتمل (تُغلق كـconsumed بلا refund).
- **287/649** بلا دليل استخدام ⇒ مرشحة للاسترجاع.

### خطة الإصلاح المقترحة (بموافقة منفصلة — التنفيذ SQL على Production)

**المرحلة 1 — منع الجديد (كود، لاحقًا):** تسجيل `usage_events.operation_id`
ضمن `metadata` في صف الحجز عند الإنشاء، أو حدث `settle` صريح في الـledger.

**المرحلة 2 — Reconciler دوري (ضمن daily-maintenance):**
- حجز عمره > 48 ساعة بلا refund ⇒ `refund_ai_credit` (idempotent بالـref).
- القاعدة آمنة افتراضيًا: الحجز غير المحسوم يُعاد لمالكه، والخصم النهائي
  يُسجَّل مستقبلًا منفصلًا.

**المرحلة 3 — معالجة المخزون الحالي:**
- الـ287 بلا دليل: استرجاع آلي (651 كريديت كحد أقصى) — مجموعها الصغير يقلل المخاطرة.
- قائمة مراجعة بشرية (CSV: user_id, ref_id, amount, age, feature) للمستخدمين
  المتأثرين، خاصة الأعمار > 30 يومًا، قبل أي refund جماعي.
- ممنوع أي تنفيذ حتى موافقة صريحة على المراحل الثلاث.

---

## 5. اكتشاف إضافي أثناء الفحص

| # | الاكتشاف | الموقع | الخطورة |
|---|---|---|---|
| X1 | `checkGuestRateLimit` **fail-open**: خطأ DB ⇒ `allowed: true` (`lib/ai/rate-limit.ts:392-395`) | حد الزائر 5/24h يُتجاوز لو فشلت قراءة ledger | P1 |
| X2 | `consumeServiceQuota` نفس المشكلة: الحصة اليومية للاستوديو `Map` محلية + إخلاء عند 5000 مفتاح | `lib/ai/service-registry.ts:164-181` | P1 (S2) |

---

## 6. الخلاصة

- `/api/ai/image` محمي من الزوار والـfree بوابة الباقة، لكنه **مسار مدفوع
  بلا محاسبة كريديت وبلا حد يومي فعلي** على serverless (S1–S3) — قرارات P1.
- لا يوجد أي مسار صور يتجاوز `guardAiAccessAndReserve` عدا الاستوديو.
- الـ649 حجزًا: 362 لها دليل استهلاك زمني، 287 بلا دليل — خطة من ثلاث مراحل
  جاهزة بموافقة منفصلة.
- P0-5: استعلامات تشخيصية + سكربت إصلاح + 5 اختبارات صلاحيات جاهزة،
  شرط الاعتماد: نجاحها على Staging أولًا.
