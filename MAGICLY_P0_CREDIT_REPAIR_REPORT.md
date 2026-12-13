# MAGICLY — P0 Credit Integrity Repair Report

**التاريخ:** 5 ديسمبر 2026
**النطاق:** P0-1 → P0-5 — كود واختبارات محلية فقط. صفر SQL، صفر migrations، صفر Push/Deploy.
**الحالة:** مكتملة — بانتظار مراجعة المالك قبل أي Commit أو P1.

---

## Executive Summary

أُصلح الخلل الحرج الذي كان يسمح باستخدام AI مدفوع برصيد صفري: الدالة الحية
`reserve_ai_credit` ترجع `success=false` **بصمت** عند نقص الرصيد أو بلوغ سقف
الحجوزات، بينما كان الكود يقرأ `.error` فقط ⇒ `error=null` يُفسَّر نجاحًا.
جميع مستهلكي الحجز الآن يستخدمون مفسّرًا موحدًا `interpretReserveResult` يمنع
تنفيذ أي مزود AI ما لم يثبت الرد نجاح الحجز صراحة.

أُغلقت بوابات توليد الصور/الفيديو أمام الزوار والمسجّلين بلا حجز في ثلاثة
مسارات (`unified-ai`، `/api/ai` فرع الوسائط، `/api/ai/image-gen`). أُضيف 25+
اختبارًا جديدًا يثبت أن **المزود لا يُستدعى فعلًا** عند فشل الحجز — لا مجرد رموز
HTTP.

**النتيجة:** 1440/1440 اختبارًا ناجحًا في `lib/ai + lib/agent + app/api`،
`tsc --noEmit` = 0 أخطاء، ESLint نظيف.

---

## 1. الملفات المعدلة

### كود الإنتاج (5 ملفات)

| الملف | التغيير |
|---|---|
| `lib/ai/ai-credit-guard.ts` | إضافة `interpretReserveResult(res, cost)` مُصدَّرة + إعادة هيكلة فرعي الزائر والمسجّل لاستخدامها |
| `app/api/unified-ai/route.ts` | كتلة الحجز أعيدت كتابتها بالمفسّر؛ سياق الصور يمرر `{ supabase, userId, isAnonymous }` — الزوار يدخلون البوابة |
| `lib/agent/action-runner.ts` | `runImage` بلا credits ⇒ **يمنع التوليد** (رسالة «متاح بعد تسجيل الدخول»، المزود لا يُستدعى)؛ الـguard يستقبل `isAnonymous` |
| `app/api/ai/route.ts` | فرع الوسائط: guard قبل المزود بسعر `CREDIT_COSTS["image-gen"]` + refund في الـcatch عند فشل المزود |
| `app/api/ai/image-gen/route.ts` | الـguard يمرر `isAnonymous` |

### اختبارات (8 ملفات — 2 جديد + 6 محدث)

| الملف | جديد/محدث | المحتوى |
|---|---|---|
| `lib/ai/__tests__/ai-credit-guard-reserve-contract.test.ts` | **جديد** | 20 حالة لعقد `interpretReserveResult` + الـguard |
| `app/api/ai/__tests__/media-credit-gate.test.ts` | **جديد** | 5 حالات لبوابة فرع الوسائط |
| `lib/ai/__tests__/ai-credit-guard-idempotency.test.ts` | محدث | mock الـrpc للشكل الحي |
| `lib/ai/__tests__/web-research-server.test.ts` | محدث | mock reserve للشكل الحي |
| `lib/ai/__tests__/conversation-summary.test.ts` | محدث | harness rpc للشكل الحي |
| `app/api/unified-ai/__tests__/billing-lifecycle.test.ts` | محدث | 16 mock + 3 اختبارات جديدة (Q/R/S) تثبت عدم استدعاء المزود |
| `lib/agent/__tests__/phase7-runimage-credit-gate.test.ts` | محدث | «بلا منفذ كريدت» انقلب إلى «لا توليد إطلاقًا» + زائر anonymous |
| `lib/ai/__tests__/phase6-s5-wiring.test.ts` | محدث | تحديث تأكيد wiring: الزوار يدخلون البوابة الآن |

---

## 2. P0-1 — عقد reserve_ai_credit (قبل/بعد)

**قبل:**

```ts
// ai-credit-guard.ts:300 (قديم) و unified-ai/route.ts:705 (قديم)
const { data, error } = await supabase.rpc("reserve_ai_credit", {...});
if (error) { /* 402/429 */ }
// error=null + success=false ⇒ يمر كأنه نجاح ⇒ استخدام مجاني برصيد 0
```

**بعد:**

```ts
export function interpretReserveResult(res, cost) {
  // success=true ⇒ ok
  // success=false + balance < cost ⇒ insufficient (402)
  // success=false + balance >= cost ⇒ سقف الحجوزات (429 AI_RESERVE_RATE_LIMIT)
  // استثناء insufficient نصي (أشكال قديمة) ⇒ insufficient
  // duplicate key ⇒ ok/duplicate (idempotency)
  // data فارغ/ناقص/غير متوقع ⇒ failed (500 RESERVE_FAILED)
}
// أي نتيجة لا تثبت النجاح ⇒ لا مزود AI، لا refund لحجز لم يحدث
```

**الاختبارات الثمانية الإلزامية** — كلها في `ai-credit-guard-reserve-contract.test.ts`:

| الحالة | النتيجة |
|---|---|
| `success=true, error=null` يسمح | ✅ |
| `success=false, error=null` يمنع | ✅ (402 نقص / 429 سقف) |
| نقص الرصيد ⇒ 402 | ✅ |
| سقف الحجوزات ⇒ 429 + Retry-After 3h | ✅ |
| خطأ RPC يمنع التنفيذ | ✅ |
| استجابة غير متوقعة/ناقصة ⇒ 500 RESERVE_FAILED | ✅ |
| لا استدعاء لمزود AI عند فشل الحجز | ✅ |
| لا خصم/refund إضافي | ✅ (`update_ai_ledger_metadata` فقط عند ok) |

**المسارات المغطاة بالحماية الموحدة:** `ai-credit-guard.ts` (الزائر + المسجّل)،
`unified-ai/route.ts` (الشات + الصور)، `action-runner.runImage`،
`/api/ai` فرع الوسائط + النصوص، `/api/ai/image-gen`،
`web-research-server` (عبر `guardAiAccessAndReserve`)، slides-route و
lecture-intensive-guard و quota-check (توك الـguard نفسه — أُصلحت تلقائيًا).

---

## 3. P0-2 — بوابات الصور

| المسار | قبل | بعد |
|---|---|---|
| `/api/unified-ai` (صور) | الزوار خارج البوابة كليًا | `{ supabase, userId, isAnonymous }` ⇒ الزائر: checkGuestRateLimit (5/24h) ثم reserve ⇒ 429 GUEST_RATE_LIMIT |
| `/api/ai` فرع الوسائط | يرجع **قبل** الـguard ⇒ توليد مدفوع بلا حجز حتى للمسجّلين | guard بـ `CREDIT_COSTS["image-gen"]` قبل أي مزود + refund عند فشل المزود بنفس refId |
| `action-runner.runImage` بلا credits | كارثة mock — توليد مجاني | **منع التوليد نهائيًا** — المزود لا يُستدعى |
| `/api/ai/image-gen` | guard موجود | + `isAnonymous` |

ملاحظة: الزائر anonymous برصيد 0 يحصل 429 GUEST_RATE_LIMIT — سلوك مقصود ومقبول
(حد الزائر يسبق فحص الرصيد).

---

## 4. P0-3 — تجربة الاشتراك المفتوحة (قرار مطلوب — لم يُغير شيء)

- **المصدر:** `lib/ai/trial.ts:15` — نهاية التجربة `2026-12-21`؛
  `quota-check.ts:107/225` — التجربة ترفع الحدود.
- **الحكم:** تجاوز الحدود ناتج عن **تصميم مقصود** (تجربة ترويجية موقوتة)، وليس
  خطأ. لكنها تُبقي ثغرة حدود فعليًا مفتوحة حتى تاريخ الانتهاء.
- **الخيارات (تحتاج قرارك):**
  1. **إبقاء** كما هو — مخاطرة تكلفة AI حقيقية حتى 21 ديسمبر.
  2. **تقليص** الحدود المرفوعة لقيمة قريبة من Plan العادي — يتطلب migration صغيرة.
  3. **إنهاء فوري** — إزالة رفع الحدود من `quota-check`.
- لم يُنفذ أي خيار. لا تعديل على تواريخ أو صلاحيات أو اشتراكات.

## 5. P0-4 — التسويات المعلقة (تحليل فقط — ممنوع التنفيذ)

> **تحديث 2026-12-05 (قراءة فقط):** الحالة الحية مؤكدة: **649 حجزًا / 651 كريدت
> / 22 مستخدمًا**، أقدمها 2026-09-01 وأحدثها اليوم ⇒ المشكلة مستمرة. الربط
> المباشر بين `ai_usage_events.operation_id` و`ledger.ref_id` مستحيل (0 تطابق)،
> لكن الربط الزمني (±دقيقة لنفس المستخدم) يُظهر أن **362/649** لها دليل استهلاك
> و**287/649** بلا دليل — خطة المعالجة الثلاثية بالتفصيل في
> `MAGICLY_P0_ADDITIONAL_VERIFICATION.md` §4.

- **الحجم:** 649 حجزًا معلقًا / 651 credit / 22 مستخدمًا (من التدقيق السابق).
- **السبب البنيوي:** الخصم النهائي لا يترك أثرًا في جدول الحجوزات
  (settle/confirm غير مستدعيين)، و`usage_events` غير مربوطة بالـledger ⇒ لا
  يمكن التمييز بين استهلاك مشروع وحجز مهجور من البيانات وحدها.
- **التصميم المقترح (دون تنفيذ):** reconciler ضمن `daily-maintenance` يحرر
  حجوزات أقدم من 24–48h بلا تحرير عبر `refund_ai_credit` (idempotent)،
  + قائمة مراجعة بشرية للأعمار الكبيرة أو المبالغ العالية.
- **ممنوع أي Refund جماعي أو Settlement تلقائي** — بانتظار موافقة منفصلة.

## 6. P0-5 — أمان ai_service_usage_daily (SQL مقترح — لم يُطبق)

```sql
-- 1) إسقاط السياسة الخدمية المفتوحة
DROP POLICY IF EXISTS ai_service_usage_daily_service_all ON public.ai_service_usage_daily;

-- 2) سحب الكتابة من العملاء
REVOKE ALL ON public.ai_service_usage_daily FROM anon, authenticated;

-- 3) تحصين شرط المالك في 5 RPCs للعداد اليومي:
--    IF coalesce((auth.jwt()->>'role'),'') <> 'service_role'
--       AND (auth.uid() IS NULL OR auth.uid() <> p_user_id) THEN
--      RAISE EXCEPTION 'FORBIDDEN';
--    END IF;

-- 4) سحب EXECUTE عن grant_monthly_credits من authenticated
REVOKE EXECUTE ON FUNCTION public.grant_monthly_credits(...) FROM authenticated;
```

هذا **نص مقترح داخل التقرير فقط** — لم يُنشئ أي migration file ولم يُنفذ أي SQL.

---

## 7. نتائج التحقق

| الفحص | النتيجة |
|---|---|
| `npx vitest run` (lib/ai + lib/agent + app/api) | **1440/1440 ناجح** (100 ملف) |
| suite الكريدت المستهدفة (7 ملفات) | 90/90 ناجح |
| `npx tsc --noEmit` | 0 أخطاء |
| `npx eslint` على كل الملفات المعدلة | 0 أخطاء |
| مسارات مدفوعة تتجاوز الحماية (ضمن النطاق المفحوص) | لم يُعثر على واحد |

### ما لم يتم التحقق منه

> **تحديث 2026-12-05:** أُجري تحقق إضافي مخصص (قراءة فقط) — التفاصيل الكاملة في
> `MAGICLY_P0_ADDITIONAL_VERIFICATION.md`:
> - `/api/ai/image` فُحص كاملًا: الزوار والـfree محجوبان بوابة الباقة (403)،
>   لكنه **مسار مدفوع بلا حجز كريديت وبلا حد يومي فعلي** (عدّاد في الذاكرة،
>   NOT ENFORCED على serverless) — مسجّل P1، خارج نطاق هذه الدفعة.
> - جُردت **جميع** مواقع استدعاء المزودين المدفوعين (36 موقعًا) — لا يوجد مسار
>   صور يتجاوز الـguard عدا الاستوديو أعلاه.
> - خطة تزامن Staging جاهزة (6 سيناريوهات C1–C6 مع معايير نجاح).
> - اكتشاف إضافي: `checkGuestRateLimit` fail-open عند خطأ DB (P1).

- **`/api/ai/image` (الاستوديو)** — لم يُلمس؛ خارج نطاق الدفعة المصرح بها.
  يحتاج تدقيق بوابة مستقلًا قبل النشر.
- **اختبار الصلاحيات الفعلي على Staging** لـ P0-5 — لا يمكن إثبات أمان
  `ai_service_usage_daily` من التحليل الساكن وحده.
- **سلوك التزامن الحقيقي** (طلبان متزامنان على نفس الرصيد) — مغطى بالاختبارات
  على مستوى الـmock للـRPC؛ التحقق الفعلي يتطلب Staging.
- **Production state** — لم يُستعلم إطلاقًا في هذه الدفعة.

### مخاطر متبقية

1. `unified-ai` لا يمرر `p_amount` (افتراضي 1) — الأسعار غير موحدة عمدًا؛ مؤجل
   إلى P1 بقرارك.
2. حجوزات P0-4 المعلقة ما زالت تستهلك سقف 10/3h لمستخدميها حتى تُنفذ الـreconciler.
3. التجربة المفتوحة P0-3 ترفع الحدود حتى 2026-12-21 (قرار معلق).

### ملفات لم تُمس (حفاظًا على النطاق)

Commit `7bc6d1f4`، جميع تقارير التدقيق untracked، ملفات worktrees،
`.scratch-dbq.cjs`، بيانات/أرصدة/اشتراكات أي مستخدم.
