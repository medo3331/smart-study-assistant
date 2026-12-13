# Magicly — Production Verification Dashboard (Shadow Metering + Credits)

**Date:** 7 Dec 2026 · **Scope:** قراءة فقط تمامًا · **Production:** www.magiclly.com / Supabase
**المرجع:** `MAGICLY_SHADOW_METERING_PRODUCTION_RELEASE_REPORT.md` (نشر `7562ac0c`)

---

## 1. طريقة التشغيل الآمنة

```bash
cd C:/Desktop/smart-study-assistant
node scripts/db/production-verification-readonly.cjs
```

- **قراءة فقط حصرًا**: كل الاستعلامات `SELECT` — لا كتابة ولا RPC تغييري، ولا ينفّذ أي عملية AI.
- الاتصال من `DATABASE_URL` في `.env.local` محليًا — لا أسرار داخل الملف.
- **فلاتر اختيارية** (متغيرات بيئة، معلَّمة — آمنة من الحقن):

```bash
# قصر كل شيء على مستخدم اختبار + نافذة زمنية + feature/provider
VUSER=<uuid> VFROM=2026-12-07 VTO=2026-12-08 VFEATURE=tts VPROVIDER=elevenlabs \
  node scripts/db/production-verification-readonly.cjs
```

- الخروج: exit 0 = لا FAIL، exit 1 = يوجد FAIL (يصلح للمراقبة الدورية).
- تكرار آمن: شغّله عدة مرات يوميًا — لا يغير أي شيء.

## 2. نموذج المحاسبة (المرجع لقراءة النتائج)

| الحدث | الجدول | التوقيع |
|---|---|---|
| محاولة مزوّد (قياس ظلي) | `ai_usage_events` | `(user_id, idempotency_key, attempt_no)` + metadata: `cost_status`, `cost_usd_est`, `cost_usd_actual` |
| حجز Credits | `ai_credit_ledger` | `reason='ai_reserve'`, `delta<0`, `ref_id` |
| استرجاع | `ai_credit_ledger` | `reason='ai_refund'`, `delta>0`, **نفس `ref_id`** |
| رصيد المستخدم | محسوب | `sum(delta)` تراكميًا لكل مستخدم (لا عمود رصيد مخزّن) |

هوية الطلب المنطقي تربط الجدولين: `idempotency_key` (الأحداث) = `ref_id` (الـledger) — مثل `tts:...`, `studio:...`, `ai_req:...`.

## 3. الاختبارات ونتائجها — 7 ديسمبر 2026، 21:15 (أول جولة بعد النشر)

| ID | الاختبار | المعيار | النتيجة | الدليل |
|---|---|---|---|---|
| PRE | اتصال قراءة فقط | اتصال ناجح | ✅ PASS | `user=postgres, standby=false` |
| COV-1 | وصول أحداث القياس | events > 0 في النافذة | ⏳ **NOT VERIFIED** | صفر حركة مرور على مسارات القياس منذ النشر (~45 د) — أعد التشغيل بعد ساعات |
| COST-1 | المجهول/بلا دليل لا يظهر كتكلفة | أحداث unknown/no-evidence بلا `cost_usd_est` = 0 | ✅ PASS | 0 مخالفات |
| FB-1 | سلاسل fallback مربوطة بطلب واحد | كل attempt_no يشترك في idempotency_key | ✅ PASS | لا سلاسل في النافذة (لا مرور) |
| DUP-1 | لا تكرار أحداث للمسجّلين | `(user_id,key,attempt_no)` فريد | ✅ PASS | 0 تكرارات |
| DUP-2 | تكرار أحداث الزوار | 0 (معلوم: NULL≠NULL — مبالغة حساب لا مضاعفة فوترة) | ✅ PASS | 0 تكرارات |
| CHG-1 | لا خصم مكرر لنفس المرجع | `ai_reserve` لكل ref_id ≤ 1 | ✅ PASS | 0 تكرارات |
| CHG-2 | لا استرجاع مكرر لنفس المرجع | `ai_refund` لكل ref_id ≤ 1 | ✅ PASS | 0 تكرارات |
| CHG-3 | الاسترجاع = مقدار الخصم | `sum(refund) = -reserve` لكل زوج | ✅ PASS | كل الأزواج متسقة |
| FAIR-1 | الفشل ⇒ لا خصم معلق جديد | حجز بلا استرجاع وبلا حدث completed = 0 بعد النشر | ✅ PASS | **0 بعد النشر** (الـ649 المعروفة كلها pre-release) |
| BAL-1 | لا رصيد سالب جديد | 0 نقطة سالبة بعد 2026-12-06 | ✅ PASS | 0 نقاط |
| BAL-2 | ديون تاريخية (تشخيصي) | — | ⚠️ **WARN** | 10 حسابات (−298 أقصاها، حساب المالك، أكتوبر) — كلها **قبل عصر الإصلاحات** وأرصدتها الحالية تعافت (423، 419، 499…) — تصفيرها قرار مالك منفصل (ممنوع تعديل الأرصدة هنا) |
| REC-1 | المطابقة الكلية | supply = sum(delta) موجب ومتسق | ✅ PASS | supply = 32,484 كريدت (1,656 صفًا) |

**الإجمالي: PASS=11 · NOT VERIFIED=1 · WARN=1 · FAIL=0**

## 4. الاستعلامات المرجعية (كلها قراءة فقط)

> كلها تدعم الفلاتر: `:user_id` (uuid أو NULL للكل)، `:from`، `:to`، `:feature`، `:provider`.

### Q1 — وصول الأحداث حسب feature/provider
```sql
SELECT feature, provider, status, count(*) AS events,
  count(DISTINCT idempotency_key) AS requests,
  count(*) FILTER (WHERE attempt_no > 0) AS fallback_attempts,
  count(*) FILTER (WHERE user_id IS NULL) AS guest_events
FROM ai_usage_events
WHERE created_at BETWEEN :from AND :to AND metadata->>'shadow'='true'
  AND (:user_id::uuid IS NULL OR user_id = :user_id::uuid)
  AND (:feature::text IS NULL OR feature = :feature::text)
  AND (:provider::text IS NULL OR provider = :provider::text)
GROUP BY 1,2,3 ORDER BY events DESC;
```

### Q2 — Actual / Estimated / Unknown / No-evidence (منفصلة تمامًا)
```sql
SELECT COALESCE(metadata->>'cost_status',
         CASE WHEN metadata->>'cost_usd_est' IS NULL THEN 'unknown' ELSE 'estimated' END) AS cost_status,
  count(*) AS events,
  coalesce(sum((metadata->>'cost_usd_est')::numeric) FILTER (WHERE COALESCE(metadata->>'cost_status','estimated')='estimated'),0) AS estimated_usd,
  coalesce(sum((metadata->>'cost_usd_actual')::numeric) FILTER (WHERE metadata->>'cost_usd_actual' IS NOT NULL),0) AS actual_usd
FROM ai_usage_events
WHERE created_at BETWEEN :from AND :to AND metadata->>'shadow'='true'
  AND (:user_id::uuid IS NULL OR user_id = :user_id::uuid)
GROUP BY 1;
```

### Q3 — كل محاولة fallback مربوطة بالطلب الأصلي
```sql
SELECT user_id, idempotency_key,
  string_agg(provider || ':' || status || '#a' || attempt_no, ' → ' ORDER BY attempt_no) AS chain,
  count(*) AS attempts, max(created_at) AS latest
FROM ai_usage_events
WHERE created_at BETWEEN :from AND :to AND metadata->>'shadow'='true'
  AND (:user_id::uuid IS NULL OR user_id = :user_id::uuid)
GROUP BY 1,2 HAVING count(*) > 1 ORDER BY attempts DESC;
```

### Q4 — اكتشاف duplicate events
```sql
-- 4a: مسجّلون (يجب أن تكون فارغة دائمًا — قيد UNIQUE)
SELECT user_id, idempotency_key, attempt_no, count(*)
FROM ai_usage_events
WHERE user_id IS NOT NULL AND created_at BETWEEN :from AND :to
GROUP BY 1,2,3 HAVING count(*) > 1;
-- 4b: زوار (NULL≠NULL — مبالغة حساب معلومة، P3)
SELECT idempotency_key, count(*)
FROM ai_usage_events
WHERE user_id IS NULL AND created_at BETWEEN :from AND :to
GROUP BY 1 HAVING count(*) > 1;
```

### Q5 — اكتشاف duplicate charges/refunds
```sql
SELECT ref_id, count(*) FILTER (WHERE reason='ai_reserve') AS reserves,
  count(*) FILTER (WHERE reason='ai_refund') AS refunds,
  count(*) FILTER (WHERE reason='ai_reserve') * (SELECT count(DISTINCT reason) FROM ai_credit_ledger) AS _
FROM ai_credit_ledger
WHERE created_at BETWEEN :from AND :to
  AND (:user_id::uuid IS NULL OR user_id = :user_id::uuid)
GROUP BY ref_id
HAVING count(*) FILTER (WHERE reason='ai_reserve') > 1
    OR count(*) FILTER (WHERE reason='ai_refund') > 1;
```

### Q6 — عملية فاشلة تترك خصمًا غير مستحق (حجوزات بلا استرجاع وبلا نجاح)
```sql
SELECT l.ref_id, l.user_id, l.delta AS charged, l.created_at,
  l.created_at >= '2026-12-07' AS post_release
FROM ai_credit_ledger l
WHERE l.reason='ai_reserve'
  AND (:user_id::uuid IS NULL OR l.user_id = :user_id::uuid)
  AND NOT EXISTS (SELECT 1 FROM ai_credit_ledger f
                  WHERE f.ref_id=l.ref_id AND f.reason='ai_refund' AND f.user_id=l.user_id)
  AND NOT EXISTS (SELECT 1 FROM ai_usage_events e
                  WHERE e.idempotency_key = l.ref_id AND e.status='completed')
ORDER BY l.created_at DESC LIMIT 50;
-- ⚠️ الـ649 المعروفة (pre-release) تظهر هنا — قرارها في MAGICLY_RECONCILIATION_DESIGN.md
-- الجديد بعد النشر يجب أن يكون صفرًا.
```

### Q7 — الرصيد قبل/بعد كل عملية (running balance)
```sql
SELECT user_id, created_at, reason, ref_id, delta,
  sum(delta) OVER (PARTITION BY user_id ORDER BY created_at, id) AS balance_after
FROM ai_credit_ledger
WHERE (:user_id::uuid IS NULL OR user_id = :user_id::uuid)
  AND created_at BETWEEN :from AND :to
ORDER BY user_id, created_at DESC LIMIT 100;
```

### Q8 — مطابقة الرصيد المعروض مع الدفتر (Reconciliation)
```sql
-- رصيد أي مستخدم الآن = مجموع دلتاه الكاملة:
SELECT user_id, coalesce(sum(delta),0) AS ledger_balance
FROM ai_credit_ledger WHERE user_id = :user_id::uuid GROUP BY user_id;
-- المقارنة مع رصيد الواجهة (profiles/credits column إن وُجد) = اختبار "المعروض = الحقيقي"
```

## 5. جولة المراقبة الموصى بها

| التوقيت | الفحص | المعيار |
|---|---|---|
| بعد 3–6 ساعات من النشر | COV-1 | أحداث shadow من حركة عضوية (خصوصًا `chat`/`tts`) |
| بعد 24 ساعة | FAIR-1 + BAL-1 | صفر خصومات معلقة جديدة + صفر أرصدة سالبة جديدة |
| بعد 24 ساعة | Q5 + DUP-1 | صفر تكرارات |
| بعد أسبوع | Q2 | بيانات كافية لإعادة معايرة الأسعار PROPOSED (قرار المالك) |

## 6. إقرار الحدود

✅ قراءة فقط — لا SQL كتابة · ✅ لا migrations · ✅ لا تعديل أرصدة (الديون التاريخية BAL-2 **معروضة لا معالجة**) · ✅ لا عمليات AI مدفوعة · ✅ لا حسابات طلاب حقيقية (فلاتر المستخدم اختيارية لأصحاب قرار) · ✅ لا Commit/Push/Deploy · ✅ الكود المنشور لم يُلمس.
