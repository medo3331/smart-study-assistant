# Magicly — image-gen Shadow Metering Fix Report

**Date:** 6 Dec 2026 · **Repo:** `feat/community-c1-discovery` @ `dc8cf94a` (لم يتغير)
**النطاق:** إصلاح تمرير `operationId` في `app/api/ai/image-gen/route.ts` فقط — لا SQL، لا DB، لا Commit/Push/Deploy، لا مسارات أخرى.

---

## 1. نتيجة الفحص (قبل التعديل)

| النقطة | الدليل | النتيجة |
|---|---|---|
| عقد `recordAiUsage` | `usage-accounting.ts:79` — `operationId?: string \| null`، يُدرج **مباشرة** في `operation_id` بلا أي تحويل (`:314`) | العقد: قيمة uuid حقيقية أو `null` — لا تحقق وقتي |
| عمود `operation_id` | `db/16-ai-usage-events.sql:32` — `operation_id uuid`، ولا يوجد migration لاحق يغيّره | uuid صارم على مستوى PostgreSQL |
| صيغة `guard.refId` | image-gen يستدعي `guardAiAccessAndReserve` **بدون** `refId` ⇒ الافتراضي `ai_req:${serverRequestId()}` (`ai-credit-guard.ts:316,33-37`) | `"ai_req:<uuid>"` — **ليست uuid صالحة** |
| سلوك الفشل | أي خطأ إدراج يلتقطه fire-safe ويُسقط الحدث بصمت (warn فقط، `usage-accounting.ts:336-341`) | أحداث القياس كانت **تُفقد بالكامل** |
| المقارنة المرجعية | TTS (`speak/route.ts:148`) وSTT وImage Studio (A.3) تمرر `operationId: null` + المفتاح النصي في `idempotencyKey` | `operationId: null` هو العقد الصحيح — لا تخمين |

**الاستنتاج:** القيمة `"ai_req:<uuid>"` كانت تصل إلى عمود uuid ⇒ خطأ 22P02 ⇒ سقوط صامت لكل أحداث قياس image-gen. الإصلاح `operationId: null` مطابق للعقد — لا حاجة لتوقف أو موافقة إضافية.

## 2. الإصلاح

`app/api/ai/image-gen/route.ts` — داخل `metering` فقط:

```diff
         metering: {
           userId: user.id,
-          operationId: guard.refId,
+          operationId: null,
           idempotencyKey: guard.refId,
         },
```

- **هوية الطلب النصية محفوظة** في `idempotencyKey` (نص حتى 200 حرف — عمود text).
- **تمييز المحاولات** بـ`attemptNo` كما كان (داخل `generateEducationalImage` — لم يُلمس).
- **لا تغيير** في الحجز (`guardAiAccessAndReserve`)، الاسترجاع (`refundAiCreditIfNeeded`)، الردود، أو fallback.

## 3. الاختبارات الجديدة

`app/api/ai/image-gen/__tests__/metering.test.ts` — 5 اختبارات:

1. **`operationId=null` دائمًا** — قيمة `ai_req:<uuid>` لا تصل إلى عمود uuid أبدًا (يفشل لو رجعت القيمة القديمة).
2. **هوية الطلب في `idempotencyKey`** — مفتاح الحجز نفسه + `userId`.
3. **إعادة الطلب ⇒ هوية جديدة** — كل طلب منطقي يحصل على refId جديد من الحجز؛ منع تكرار نفس المحاولة مضمون بقيد `(user_id, idempotency_key, attempt_no)` المثبت في `shadow-meter-wiring.test.ts`.
4. **لا تغيير محاسبي** — الحجز قبل المزود، الفشل ⇒ refund **مرة واحدة بالضبط**، القياس لا يضيف ولا يكرّر.
5. **فشل الحجز ⇒ لا مولّد ولا قياس** — `generateEducationalImage` لا يُستدعى إطلاقًا.

ملاحظة نطاق: تسجيل محاولات المزوّدين أنفسهم (flux→pollinations→… بأحداث فشل/نجاح لكل attempt) يقع داخل `generateEducationalImage` وهو مغطى بـ`shadow-meter-wiring.test.ts` (10 اختبارات) — تغيير اليوم لا يلمسه.

## 4. نتائج الفحوص

| الفحص | النتيجة |
|---|---|
| `vitest run app/api/ai/image-gen/__tests__/metering.test.ts` | ✅ 5/5 |
| `npx tsc --noEmit` | ✅ نظيف — exit 0 |
| `npx eslint` (الملفان) | ✅ 0/0 |
| المجموعة الكاملة `npx vitest run` | ✅ **4247 passed / 0 failed** |

## 5. مراجعة الـdiff

- التغيير الوحيد لهذه المهمة: `operationId: null` + تعليق العقد داخل `metering`.
- Hunks أخرى ظاهرة في الـdiff مقابل HEAD (`isAnonymous` في استدعاء البوابة، الكتلة نفسها كعمل Phase A غير مُودع) هي **عمل جلسات سابقة متزامن محفوظ كما هو** — لم يُعدَّل.
- عدد المدخلات dirty انخفض 119→119 خطوطًا ضمن نفس الملفات المتوقعة فقط؛ لا ملف جديد في النطاق إلا اختبار اليوم.

## 6. ما يبقى

1. **تحقق إنتاجي واحد:** الاستعلام على `ai_usage_events` بعد نشر الإصلاح للتأكد من بدء تدفق أحداث `image_gen` (بيانات ما قبل الإصلاح مفقودة نهائيًا — فجوة قياس تاريخية، لا أثر مالي).
2. التقرير الأب `MAGICLY_PHASE_A3_REPORT.md §6` — هذا البند مُغلق الآن.

## 7. إقرار الحدود

✅ لا SQL / DB / Production / Staging · ✅ لا Commit / Push / Deploy · ✅ لم يُعدَّل أي مسار آخر أو عمل متزامن · ✅ الحجز والخصم والاسترجاع وfallback كما هي · ✅ الفحص أكّد العقد فلم يكن هناك حاجة للتوقف عن التخمين.

## 8. القرار

**مكتمل** — image-gen يمرر سياق القياس وفق عقد usage-accounting بدقة، والأحداث لن تُسقط بعد النشر. المرحلة التالية (قياس فعلي 1–2 أسبوع ثم إعادة حساب الحصص) جاهزة.
