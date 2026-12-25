# MAGICLY — Image Studio Accounting Plan (`/api/ai/image`)

**التاريخ:** 5 ديسمبر 2026
**النطاق:** خطة فقط — **لا تنفيذ** قبل مراجعة المالك وموافقة منفصلة.
**الملف الحالي:** `app/api/ai/image/route.ts` (122 سطرًا — مفحوص كاملًا).

---

## 1. الوضع الحالي (خلاصة الفحص)

| البعد | الحالة |
|---|---|
| منع الزوار والـfree | ✅ بوابة باقة (403 PREMIUM_REQUIRED) + requireUser (401) |
| Rate limit | ✅ Redis مركزي 3/دقيقة (`checkRateLimit`) |
| حد يومي | ❌ `consumeServiceQuota` عدّاده `Map` في الذاكرة (`service-registry.ts:164`) — NOT ENFORCED على serverless، وإخلاء مفاتيح بعد 5000 |
| محاسبة الكريديت | ❌ لا حجز ولا خصم في `ai_credit_ledger` — التكلفة تُعاد للعميل فقط |
| Idempotency | ❌ لا مرجع (ref_id) للعملية |
| Fallback | `pollinations` مجاني ضمن المسار — يقلل التكلفة الفعلية لكن بلا محاسبة |

## 2. التصميم المقترح: ربط الاستوديو بالـLedger المركزي

### 2.1 التسلسل المستهدف (نفس نمط `/api/ai/image-gen`)

```
Request → requireUser → Tier gate (يبقى 403) → Redis rate limit (يبقى)
→ NEW: reserve_ai_credit(cost=صورة حسب الموديل, ref_id=idempotency key)
→ consume_service_quota (يبقى كحد يومي ثانٍ بعد ترحيله لـDB-backed RPC)
→ Provider execution (generateEducationalImage)
→ نجاح: settle (تسوية صريحة في الـledger) + recordAiOperation
→ فشل: refundAiCreditIfNeeded(نفس ref_id)
```

### 2.2 الأسعار المقترحة (قرار تسعير — للموافقة)

| الموديل | كريديت |
|---|---|
| pollinations (مجاني) | 0 |
| openrouter-flux / seedream | 2 (مطابق `CREDIT_COSTS["image-gen"]` المعتمد تجريبيًا) |
| dall-e-3 / flux-pro (Replicate) | 3 (أغلى فعليًا — يحتاج تأكيد التكلفة الفعلية) |

الحساب: السعر من `CREDIT_COSTS` حصرًا — لا أسعار محلية في الراوت.

### 2.3 Idempotency

- `ref_id = ai_img:{serverRequestId()}` أو `Idempotency-Key` من العميل إن وُجد.
- عمليات retry من العميل بنفس المفتاح ⇒ `already_existed=true` ⇒ حجز واحد.

### 2.4 ترحيل الحد اليومي من الذاكرة إلى RPC

البنية موجودة فعلًا: `consume_service_quota(p_user_id, p_service, p_limit)` —
RPC دائم على `ai_service_usage_daily` بـadvisory lock. المطلوب:

1. **إصلاح أمني أولًا** (P0-5 — انظر التقرير الختامي): فحص المالك داخل الـRPC
   يتخطى anon — يجب إحكامه قبل الاعتماد عليه من أي مسار.
2. استبدال Map بنداء الـRPC في `service-registry.ts` مع الحفاظ على
   `refund_service_quota` عند فشل المزود.
3. الحدود حسب الباقة تُمرر من `IMAGE_QUOTA_BY_TIER` (خادم-side) كما الآن.

### 2.5 ما لا يتغير

- بوابة الباقة (403) و`requireUser` — طبقتان تُبقيان الاستوديو Premium-only.
- Redis rate limit 3/دقيقة.
- Fallback إلى pollinations — لكن عند 0 كريديت لا يُستدعى المزود المدفوع أصلًا
  (والـfree-provider-only للمستخدم بلا رصيد قرار سياسي منفصل).

## 3. خطة الاختبار (عند الموافقة)

| # | الحالة | المتوقع |
|---|---|---|
| 1 | حجز ناجح + مزود ناجح | خصم سعر الموديل مرة واحدة + settle |
| 2 | رصيد غير كافٍ | 402 والمزود لا يُستدعى (حتى pollinations يُمنع إذا السعر > رصيد المستخدم؟ — لا: pollinations مجاني 0 ⇒ يمر. القرار: يمر) |
| 3 | فشل مزود بعد حجز | refund بنفس ref_id |
| 4 | retry بنفس Idempotency-Key | حجز واحد |
| 5 | حد يومي (RPC) | 402 QUOTA_EXCEEDED عند النفاذ |
| 6 | زائر / free | 401 / 403 قبل أي حجز |
| 7 | تزامن | نفس معايير C1/C4 في خطة Staging |

## 4. تسلسل التنفيذ المقترح (بموافقة منفصلة لكل خطوة)

1. **P0-5 أمنيًا:** إحكام فحص المالك في `consume_service_quota` /
   `refund_service_quota` / `peek_service_quota` (شرط anon) — شرط مسبق.
2. **كود:** ربط الحجز والsettle/refund في الراوت + اختبارات 1–7.
3. **كود:** ترحيل `consumeServiceQuota` من Map إلى RPC.
4. **Staging:** تشغيل الجولة + مراجعة التكلفة الفعلية لكل موديل قبل تثبيت الأسعار.
5. **Production:** بعد موافقة النشر فقط.

**ملاحظة تسعير:** دمج الاستوديو في نظام الكريديت يعني أن مشتركي Pro/Ultra
سيبدؤون يدفعون كريديت للصور — قرار تجاري يحتاج تأكيدًا صريحًا (بدائل:
كريديت شهري ضمن الباقة، أو أسعار مخفضة للمشتركين).
