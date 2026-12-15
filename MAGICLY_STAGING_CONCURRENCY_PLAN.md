# MAGICLY — Staging Concurrency Test Plan (C1–C6)

**التاريخ:** 5 ديسمبر 2026
**الهدف:** إثبات ذرّية الحجز وسلامة الـRefund تحت ضغط فعلي على **Staging فقط**.
**ممنوع التنفيذ على Production. يتطلب موافقة منفصلة على استخدام بيئة Staging.**

---

## 1. البيئة والبيانات الاختبارية

- DATABASE_URL الخاص بـ **Staging** منفصل تمامًا عن Production (تحقق قبل التشغيل:
  استعلام `SELECT current_database()` وتوثيقه في سجل التشغيل).
- مستخدمان اختباريان ينشآن في Staging فقط:

| المعرّف | الدور | الرصيد الابتدائي (via `admin_grant` service_role) |
|---|---|---|
| `stg-user-A` | مستخدم برصيد محدود | **5 credits** |
| `stg-user-B` | مستخدم برصيد 1 | **1 credit** |
| `stg-guest-C` | زائر (anonymous auth) | 0 |

- كل سيناريو يستخدم بادئة ref_id مميزة: `stgc1:`, `stgc2:` … لسهولة الربط والتنظيف.
- التشغيل: سكربت `scripts/staging-concurrency-test.mjs` (يُكتب عند الموافقة) —
  `Promise.all` مع أزمنة بدء متطابقة عبر `Promise` + barrier (انتظار كل الـpromises
  للتهيئة قبل الإطلاق).

## 2. السيناريوهات

### C1 — التزامن على رصيد محدود (10 طلبات، رصيد 5)

- **الإعداد:** A برصيد 5، reserve بتكلفة 1، 10 نداءات متزامنة لـ`reserve_ai_credit`
  (أو عبر API route حقيقي إن توفر endpoint اختباري) بمراجع مختلفة.
- **المتوقع:** 5 تُرجع `success=true`، 5 تُرجع `success=false` (balance<cost)،
  لا رصيد سالب في أي لحظة.
- **Ledger assertions:**
  - `count(reason='ai_reserve' AND ref_id LIKE 'stgc1:%') = 5`
  - `sum(delta) WHERE ref_id LIKE 'stgc1:%' = -5`
  - الرصيد النهائي = 5 − 5 = 0 (`sum(delta) WHERE user_id=A`)

### C2 — Idempotency تحت التزامن (نفس المرجع)

- **الإعداد:** 5 نداءات متزامنة بنفس `ref_id = 'stgc2:same'` بتكلفة 1.
- **المتوقع:** الكل `success=true`، واحد بـ`already_existed=false` والبقية
  `already_existed=true`، أو بالحد الأدنى: أثر صف واحد فقط.
- **Ledger assertions:** `count(reason='ai_reserve' AND ref_id='stgc2:same') = 1`
  وخصم واحد فقط.

### C3 — فشل DB بعد نجاح المزود (محاكاة)

- **الإعداد:** حجز ناجح، ثم قطع الاتصال (timeout) قبل التسوية/الاستخدام.
  التنفيذ: إيقاف مؤقت للشبكة أو صلاحية مؤقتة للكتابة على جدول الاختبار.
- **المتوقع:** الحجز يبقى معلقًا (يُلتقط لاحقًا بواسطة Reconciler >48h) —
  **لا خصم مزدوج ولا رصيد سالب**.
- **Ledger assertions:** صف الحجز موجود، لا صف `ai_refund` لنفس المرجع
  إلا بعد تشغيل الـreconciler اليدوي، والرصيد ≥ 0 في كل اللقطات.

### C4 — Refund تحت التزامن (فشل مزود)

- **الإعداد:** 10 حجوزات ناجحة، ثم 3 من مزوديها يفشلون (mock 503 عبر route) ⇒
  `refund_ai_credit` لكل فاشل.
- **المتوقع:** 3 refunds بالضبط، كل مرجع يظهر مرة واحدة في `ai_refund`،
  والاستدعاء المكرر يعيد `already_refunded=true` بلا صف ثانٍ.
- **Ledger assertions:**
  - `count(reason='ai_refund' AND ref_id LIKE 'stgc4:%') = 3`
  - لا مرجع يظهر مرتين، و`min(balance) >= 0`

### C5 — تجاوز Daily Limit بالتزامن (مستخدم مسجل)

- **الإعداد:** حد يومي معروف للخطة على Staging (مثلاً 5)، إرسال 20 طلبًا متزامنًا
  عبر المسار الفعلي مع نفس `kind`.
- **المتوقع:** ≤ 5 عمليات تتجاوز البوابة؛ البقية 429.
- **Ledger assertions:** صفوف الحجز للمرجعيات الناجحة ≤ 5، وعدد
  `ai_service_usage_daily.used` للـuser/service اليوم ≤ 5.

### C6 — تجاوز حد الزائر بالتزامن

- **الإعداد:** `stg-guest-C`، 20 طلبًا متزامنًا (حد الزائر 5/24h).
- **المتوقع:** ≤ 5 حجوزات، البقية 429 GUEST_RATE_LIMIT.
- **Ledger assertions:** `count(ai_reserve WHERE user_id=guest-C AND created_at > now()-24h) <= 5`

### C7 (إضافة) — فشل بنية تحتية أثناء فحص حد الزائر

- **الإعداد:** إيقاف مؤقت للـDB أثناء طلبات الزائر المتزامنة.
- **المتوقع:** 503 RATE_LIMIT_UNAVAILABLE (fail-closed بعد إصلاح Task 1) —
  **لا استدعاء مزود ولا حجز** أثناء العجز عن التحقق.

## 3. التنظيف الآمن لبيانات الاختبار

1. تحديد كل بيانات الاختبار بالمراجع: `ref_id LIKE 'stgc%'` و
   `user_id IN (stg-user-A, stg-user-B, stg-guest-C)`.
2. الترتيب: عكس الاعتماديات — حذف صفوف `ai_refund` ثم `ai_reserve` ثم
   `owner_usage` للمستخدمين الثلاثة، ثم صفوف `ai_service_usage_daily` لليوم
   الحالي للمستخدمين الثلاثة، ثم حذف صفوف `credit_grants` وprofiles.
3. التنظيف بـ service_role على **Staging فقط**، مع لقطة قبلية
   (`SELECT * WHERE ...` محفوظة في سجل التشغيل) وعدّاد تحقق بعد التنظيف = 0.
4. ممنوع أي DELETE يفتقر إلى بادئة `stgc`/المستخدمين الثلاثة.

## 4. معايير نجاح الجولة

| السيناريو | المعيار |
|---|---|
| C1 | 5 نجاحات بالضبط + لا سالب |
| C2 | صف حجز واحد بالمرجع |
| C3 | لا خصم مزدوج + الرصيد ≥ 0 |
| C4 | 3 refunds بالضبط، لا تكرار |
| C5 | ≤ 5 تجاوزا البوابة |
| C6 | ≤ 5 للزائر |
| C7 | 503 للجميع أثناء العجز + صفر حجوزات |

فشل أي معيار ⇒ إيقاف الجولة وتقرير قبل أي إصلاح.
